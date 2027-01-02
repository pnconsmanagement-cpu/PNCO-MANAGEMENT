// FILE TỰ TẠO từ server/chamCong.ts bằng "npm run build:api". Không sửa trực tiếp.
// Các hàm dùng chung với trình duyệt cần localStorage và giờ Việt Nam.
process.env.TZ = 'Asia/Ho_Chi_Minh';
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {}, removeItem() {} } });

// <define:import.meta.env>
var define_import_meta_env_default = {};

// server/chamCong.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient as createClient2 } from "@supabase/supabase-js";

// src/services/supabaseService.ts
import { createClient } from "@supabase/supabase-js";

// src/services/backendSyncService.ts
function isBackendApiAvailable() {
  if (typeof window === "undefined") return true;
  const host = window.location.hostname || "";
  if (host.endsWith(".vercel.app")) return false;
  const flag = define_import_meta_env_default?.VITE_DISABLE_BACKEND_API;
  if (flag === "true" || flag === "1") return false;
  return true;
}

// src/utils/workerLink.ts
var readToken = () => {
  if (typeof window === "undefined") return "";
  const match = `${window.location.search}${window.location.hash}`.match(/[?&#]t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
  return match ? match[1] : "";
};
var token = readToken();
var isTokenInLink = Boolean(token);
var isWorkerLinkPage = () => Boolean(token);

// src/services/chamCongApi.ts
var TIMEOUT_MS = 4e4;
var callChamCong = async (body, timeoutMs = TIMEOUT_MS) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("/api/cham-cong", {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : void 0,
      body: body ? JSON.stringify(body) : void 0,
      cache: "no-store",
      signal: controller.signal
    });
    const data = await res.json();
    if (data && typeof data.ok === "boolean") return data;
    throw new Error(`HTTP ${res.status}`);
  } catch {
    return { ok: false, code: "MAT_MANG", loi: "Kh\xF4ng k\u1EBFt n\u1ED1i \u0111\u01B0\u1EE3c m\xE1y ch\u1EE7, h\xE3y ki\u1EC3m tra m\u1EA1ng r\u1ED3i th\u1EED l\u1EA1i." };
  } finally {
    clearTimeout(timer);
  }
};

// src/services/managerSession.ts
var SESSION_KEY = "pncons_auth_session";
var TOKEN_KEY = "pncons_manager_token";
var RENEW_BEFORE_MS = 5 * 60 * 1e3;
var RETRY_AFTER_MS = 60 * 1e3;
var readSession = () => {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    const session = raw ? JSON.parse(raw) : null;
    return session?.username && session?.token ? session : null;
  } catch {
    return null;
  }
};
var locked = false;
var readToken2 = () => {
  try {
    return JSON.parse(sessionStorage.getItem(TOKEN_KEY) || "null");
  } catch {
    return null;
  }
};
var retryAt = 0;
var request = null;
var sessionRejected = false;
var isFresh = (t, sessionToken, marginMs) => Boolean(t && t.sessionToken === sessionToken && t.expiresAt - Date.now() > marginMs);
var getManagerToken = async () => {
  const session = readSession();
  if (!session) return null;
  const saved = readToken2();
  if (saved && isFresh(saved, session.token, RENEW_BEFORE_MS)) return saved.accessToken;
  const usable = saved && isFresh(saved, session.token, 0) ? saved.accessToken : null;
  if (Date.now() < retryAt) return usable;
  request ||= callChamCong({ action: "phien", session }, 15e3).then((res) => {
    if (res.ok === false) {
      sessionRejected = res.code === "HET_PHIEN";
      retryAt = Date.now() + RETRY_AFTER_MS;
      return null;
    }
    sessionRejected = false;
    locked = true;
    const next = { accessToken: res.accessToken, expiresAt: res.expiresAt, sessionToken: session.token };
    try {
      sessionStorage.setItem(TOKEN_KEY, JSON.stringify(next));
    } catch {
    }
    return res.accessToken;
  }).finally(() => {
    request = null;
  });
  return await request || usable;
};
var noteAccessDenied = () => {
  if (readToken2()) return;
  retryAt = 0;
};

// src/data/mockSeasonalWorkers.ts
function getDayOfWeekInfo(dateStr, periodYear = 2026, periodMonth) {
  let d = 1;
  let m = periodMonth || 9;
  let y = periodYear;
  if (dateStr.includes("/")) {
    const parts = dateStr.split("/");
    d = parseInt(parts[0], 10);
    m = parseInt(parts[1], 10);
    if (parts.length >= 3) {
      y = parseInt(parts[2], 10);
    } else if (periodMonth) {
      if (periodMonth === 1 && m === 12) y = periodYear - 1;
      else if (periodMonth === 12 && m === 1) y = periodYear + 1;
    }
  } else if (dateStr.includes("-")) {
    const parts = dateStr.split("-");
    y = parseInt(parts[0], 10);
    m = parseInt(parts[1], 10);
    d = parseInt(parts[2], 10);
  }
  const dateObj = new Date(y, m - 1, d, 12, 0, 0);
  const dayIdx = dateObj.getDay();
  const dayOfWeeks = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const dayNames = ["Ch\u1EE7 Nh\u1EADt", "Th\u1EE9 Hai", "Th\u1EE9 Ba", "Th\u1EE9 T\u01B0", "Th\u1EE9 N\u0103m", "Th\u1EE9 S\xE1u", "Th\u1EE9 B\u1EA3y"];
  return {
    dayOfWeek: dayOfWeeks[dayIdx],
    dayName: dayNames[dayIdx],
    isSunday: dayIdx === 0
  };
}
function getWeeksForMonth(year, month) {
  const firstDay = new Date(year, month - 1, 1);
  const lastDay = new Date(year, month, 0);
  const firstDayOfWeek = firstDay.getDay();
  const diffToMonday = firstDayOfWeek === 0 ? -6 : 1 - firstDayOfWeek;
  const startMonday = new Date(year, month - 1, 1 + diffToMonday);
  const weeks = [];
  const curMonday = new Date(startMonday.getFullYear(), startMonday.getMonth(), startMonday.getDate());
  let wNum = 1;
  while (curMonday <= lastDay) {
    const dates = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(curMonday.getFullYear(), curMonday.getMonth(), curMonday.getDate() + i);
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      dates.push(`${dd}/${mm}`);
    }
    const startStr = dates[0];
    const endStr = dates[6];
    const id = `W${wNum}`;
    weeks.push({
      id,
      weekNum: wNum,
      label: `Tu\u1EA7n ${wNum} (${startStr} - ${endStr})`,
      shortLabel: `Tu\u1EA7n ${wNum}`,
      startDay: parseInt(dates[0].split("/")[0], 10),
      endDay: parseInt(dates[6].split("/")[0], 10),
      dates
    });
    wNum++;
    curMonday.setDate(curMonday.getDate() + 7);
  }
  return weeks;
}
function getBiWeeklyPeriodsForMonth(year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const mStr = String(month).padStart(2, "0");
  const yStr = String(year);
  const d1Dates = [];
  for (let i = 1; i <= 15; i++) {
    d1Dates.push(`${String(i).padStart(2, "0")}/${mStr}`);
  }
  const d2Dates = [];
  for (let i = 16; i <= daysInMonth; i++) {
    d2Dates.push(`${String(i).padStart(2, "0")}/${mStr}`);
  }
  return [
    {
      id: "BI1",
      periodKey: `${yStr}-${mStr}_BI1`,
      cycleType: "2_WEEKS",
      label: `\u0110\u1EE3t 1 (01/${mStr} - 15/${mStr})`,
      shortLabel: "\u0110\u1EE3t 1 (1 - 15)",
      startDate: `01/${mStr}`,
      endDate: `15/${mStr}`,
      startDay: 1,
      endDay: 15,
      dates: d1Dates,
      maxStandardDays: 13,
      year,
      month
    },
    {
      id: "BI2",
      periodKey: `${yStr}-${mStr}_BI2`,
      cycleType: "2_WEEKS",
      label: `\u0110\u1EE3t 2 (16/${mStr} - ${daysInMonth}/${mStr})`,
      shortLabel: `\u0110\u1EE3t 2 (16 - ${daysInMonth})`,
      startDate: `16/${mStr}`,
      endDate: `${daysInMonth}/${mStr}`,
      startDay: 16,
      endDay: daysInMonth,
      dates: d2Dates,
      maxStandardDays: daysInMonth - 15 >= 15 ? 13 : 12,
      year,
      month
    }
  ];
}
function getMonthlyPeriodForMonth(year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const mStr = String(month).padStart(2, "0");
  const yStr = String(year);
  const monthDates = [];
  for (let i = 1; i <= daysInMonth; i++) {
    monthDates.push(`${String(i).padStart(2, "0")}/${mStr}`);
  }
  return [
    {
      id: "M1",
      periodKey: `${yStr}-${mStr}_MONTH`,
      cycleType: "1_MONTH",
      label: `C\u1EA3 th\xE1ng ${mStr}/${year} (01/${mStr} - ${daysInMonth}/${mStr})`,
      shortLabel: `C\u1EA3 th\xE1ng ${mStr}`,
      startDate: `01/${mStr}`,
      endDate: `${daysInMonth}/${mStr}`,
      startDay: 1,
      endDay: daysInMonth,
      dates: monthDates,
      maxStandardDays: 26,
      year,
      month
    }
  ];
}
function getPayrollPeriods(year, month, cycleType = "1_WEEK") {
  const mStr = String(month).padStart(2, "0");
  const yStr = String(year);
  if (cycleType === "1_MONTH" || cycleType === "TEAM") {
    return getMonthlyPeriodForMonth(year, month).map((p) => ({
      ...p,
      cycleType
    }));
  }
  if (cycleType === "2_WEEKS") {
    return getBiWeeklyPeriodsForMonth(year, month);
  }
  const weeks = getWeeksForMonth(year, month);
  return weeks.map((w) => ({
    id: w.id,
    periodKey: `${yStr}-${mStr}_${w.id}`,
    cycleType: "1_WEEK",
    label: w.label,
    shortLabel: w.shortLabel,
    startDate: w.dates[0],
    endDate: w.dates[w.dates.length - 1],
    startDay: w.startDay,
    endDay: w.endDay,
    dates: w.dates,
    maxStandardDays: 6,
    year,
    month
  }));
}
function resolveDateInPeriod(dateStr, pYear, pMonth) {
  const parts = String(dateStr || "").split("/");
  const day = parseInt(parts[0], 10);
  const month = parts.length > 1 ? parseInt(parts[1], 10) : pMonth;
  if (isNaN(day) || isNaN(month)) return null;
  let year = pYear;
  if (pMonth === 1 && month === 12) {
    year = pYear - 1;
  } else if (pMonth === 12 && month === 1) {
    year = pYear + 1;
  }
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  return { year, month, day, monthKey };
}
function getMonthlyDayDetailForDate(monthlyAttendance, dateStr, pYear, pMonth, strictMonthOnly = false) {
  if (!monthlyAttendance) return void 0;
  const resolved = resolveDateInPeriod(dateStr, pYear, pMonth);
  if (!resolved) return void 0;
  if (strictMonthOnly && resolved.month !== pMonth) return void 0;
  const pickDay = (daysMap, dayNum) => {
    if (!daysMap || typeof daysMap !== "object") return void 0;
    return daysMap[dayNum] ?? daysMap[String(dayNum)] ?? daysMap[String(dayNum).padStart(2, "0")];
  };
  const direct = pickDay(monthlyAttendance[resolved.monthKey]?.days, resolved.day);
  if (direct !== void 0) return direct;
  if (resolved.month !== pMonth) {
    const pMonthKey = `${pYear}-${String(pMonth).padStart(2, "0")}`;
    const candidate = pickDay(monthlyAttendance[pMonthKey]?.days, resolved.day);
    const expectedPrefix = `${String(resolved.day).padStart(2, "0")}/${String(resolved.month).padStart(2, "0")}`;
    if (candidate && typeof candidate.dateStr === "string" && candidate.dateStr.startsWith(expectedPrefix)) {
      return candidate;
    }
  }
  return void 0;
}
function createEmptyTimesheetForPeriod(period) {
  const pYear = period.year || parseInt(period.periodKey?.split("-")[0], 10) || 2026;
  const pMonth = period.month || parseInt(period.periodKey?.split("-")[1]?.split("_")[0], 10) || 9;
  return period.dates.map((dateStr) => {
    const { dayOfWeek, dayName, isSunday } = getDayOfWeekInfo(dateStr, pYear, pMonth);
    return {
      dayOfWeek,
      dayName,
      dateLabel: dateStr,
      workUnits: 0,
      // Mặc định 0 công
      otHours: 0,
      shiftType: "DAY",
      note: isSunday ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ch\u01B0a ch\u1EA5m c\xF4ng"
    };
  });
}
function normalizeSingleTeamVoucher(v, fallbackWorker, orderIndex) {
  const sal = Math.max(0, Math.round(Number(v.salaryByDays ?? 0)));
  const bonus = Math.max(0, Math.round(Number(v.otherBonus ?? 0)));
  const adv = Math.max(0, Math.round(Number(v.advancePayment ?? 0)));
  const totInc = sal + bonus;
  const hasTax = v.hasTaxCommitment ?? fallbackWorker.hasTaxCommitment ?? true;
  const tax = !hasTax && totInc >= 2e6 ? Math.round(totInc * 0.1) : 0;
  const totDed = tax + adv;
  const net = Math.max(0, totInc - totDed);
  return {
    id: v.id || `TVOUCHER_${Date.now()}_${orderIndex}_${Math.random().toString(36).slice(2, 7)}`,
    ...v.batchCode ? { batchCode: String(v.batchCode).trim() } : {},
    ...v.batchTitle ? { batchTitle: String(v.batchTitle).trim() } : {},
    orderIndex,
    paymentDate: String(v.paymentDate || fallbackWorker.paymentDate || "").trim(),
    project: String(v.project || fallbackWorker.project || "").trim(),
    salaryByDays: sal,
    otherBonus: bonus,
    advancePayment: adv,
    hasTaxCommitment: hasTax,
    personalIncomeTax: tax,
    totalIncome: totInc,
    totalDeductions: totDed,
    netSalary: net,
    notes: v.notes,
    updatedAt: v.updatedAt || Date.now(),
    ...parseTeamVoucherPeriodMonth(v.periodMonth) ? { periodMonth: String(v.periodMonth).trim() } : {}
  };
}
function extractTeamPeriodVouchers(rec, fallbackWorker) {
  if (!rec) return [];
  if (Array.isArray(rec.teamVouchers)) {
    if (rec.teamVouchers.length === 0) return [];
    return rec.teamVouchers.map(
      (v, idx) => normalizeSingleTeamVoucher(v, fallbackWorker, idx + 1)
    );
  }
  const hasLegacyActivity = Boolean(rec.isRecorded) || Number(rec.salaryByDays || 0) > 0 || Number(rec.actualWorkDays || 0) > 0;
  if (!hasLegacyActivity) return [];
  const legacySalary = rec.salaryByDays !== void 0 && rec.salaryByDays > 0 && (!rec.actualWorkDays || rec.actualWorkDays === 1) ? Number(rec.salaryByDays) : Number(rec.salaryByDays || rec.dailyRate || 0);
  const legacyBonus = Number(rec.mealAllowance || 0) + Number(rec.travelSafetyAllowance || 0) + Number(rec.otherBonus || 0);
  return [
    normalizeSingleTeamVoucher(
      {
        id: `LEGACY_${rec.periodKey || "TEAM_M1"}`,
        orderIndex: 1,
        paymentDate: rec.paymentDate || fallbackWorker.paymentDate || "",
        project: rec.project || fallbackWorker.project || "",
        salaryByDays: legacySalary,
        otherBonus: legacyBonus,
        advancePayment: Number(rec.advancePayment || 0),
        hasTaxCommitment: rec.hasTaxCommitment ?? fallbackWorker.hasTaxCommitment ?? true,
        notes: rec.notes,
        updatedAt: rec.updatedAt || 0
      },
      fallbackWorker,
      1
    )
  ];
}
function getTeamHistoryPeriodKey(year, month) {
  return `${year}-${String(month).padStart(2, "0")}_TEAM`;
}
function isTeamPeriodKey(periodKey) {
  return Boolean(periodKey && periodKey.endsWith("_TEAM"));
}
function getTeamVoucherSourceMonth(id) {
  const m = String(id || "").match(/^PR-TEAMKL-(\d{1,2})_(\d{4})-/);
  if (!m) return null;
  const month = Number(m[1]);
  const year = Number(m[2]);
  if (!(month >= 1 && month <= 12) || !(year >= 2e3)) return null;
  return { year, month };
}
function parseTeamVoucherPeriodMonth(raw) {
  const m = String(raw || "").trim().match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!(month >= 1 && month <= 12) || !(year >= 2e3)) return null;
  return { year, month };
}
var formatTeamVoucherPeriodMonth = (year, month) => `${year}-${String(month).padStart(2, "0")}`;
function isCopiedTeamVoucher(a, b) {
  if (a.id && b.id && a.id === b.id) return true;
  const codeA = String(a.batchCode || "").replace(/\s+/g, "").toUpperCase();
  const codeB = String(b.batchCode || "").replace(/\s+/g, "").toUpperCase();
  return Boolean(codeA) && codeA === codeB && Math.round(Number(a.salaryByDays || 0)) === Math.round(Number(b.salaryByDays || 0)) && Math.round(Number(a.otherBonus || 0)) === Math.round(Number(b.otherBonus || 0));
}
var correctedTeamVoucherDate = (v, year, month) => {
  const mm = String(month).padStart(2, "0");
  const fromNotes = (String(v.notes || "").match(/Ngày chi:\s*(\d{4}-\d{2}-\d{2})/) || [])[1];
  if (fromNotes && fromNotes.startsWith(`${year}-${mm}-`)) return fromNotes;
  if (String(v.paymentDate || "").startsWith(`${year}-${mm}-`)) return String(v.paymentDate);
  return fromNotes || String(v.paymentDate || "") || `${year}-${mm}-28`;
};
var withTeamVoucherTotals = (rec, vouchers) => {
  const sum = (f) => vouchers.reduce((s2, v) => s2 + (Number(f(v)) || 0), 0);
  const last = vouchers[vouchers.length - 1];
  return {
    ...rec,
    cycleType: "TEAM",
    dailyRate: 0,
    isRecorded: vouchers.length > 0,
    actualWorkDays: vouchers.length > 0 ? 1 : 0,
    salaryByDays: sum((v) => v.salaryByDays),
    otherBonus: sum((v) => v.otherBonus),
    totalIncome: sum((v) => v.totalIncome),
    personalIncomeTax: sum((v) => v.personalIncomeTax),
    advancePayment: sum((v) => v.advancePayment),
    totalDeductions: sum((v) => v.totalDeductions),
    netSalary: sum((v) => v.netSalary),
    ...last ? { paymentDate: last.paymentDate, project: last.project || rec.project } : {},
    teamVouchers: vouchers
  };
};
var placementCache = /* @__PURE__ */ new WeakMap();
var keyOfMonth = (ym) => getTeamHistoryPeriodKey(ym.year, ym.month);
function planTeamVoucherPlacement(records) {
  const cached = placementCache.get(records);
  if (cached) return cached;
  const teamKeys = Object.keys(records).filter((k) => /^\d{4}-\d{2}_TEAM$/.test(k)).sort();
  const entries = [];
  teamKeys.forEach((key) => {
    const rec = records[key];
    if (!rec || !Array.isArray(rec.teamVouchers)) return;
    rec.teamVouchers.forEach((v) => {
      if (!v) return;
      const st = parseTeamVoucherPeriodMonth(v.periodMonth);
      const ih = getTeamVoucherSourceMonth(v.id);
      entries.push({ key, v, stamp: st ? keyOfMonth(st) : null, idHome: ih ? keyOfMonth(ih) : null });
    });
  });
  const groupOf = /* @__PURE__ */ new Map();
  const groups = [];
  entries.forEach((e) => {
    const g = groups.find((grp) => grp.some((o) => o.key !== e.key && isCopiedTeamVoucher(o.v, e.v)));
    if (g) {
      g.push(e);
      groupOf.set(e, g);
    } else {
      const ng = [e];
      groups.push(ng);
      groupOf.set(e, ng);
    }
  });
  const fixes = [];
  const keepByKey = /* @__PURE__ */ new Map();
  const addToKey = /* @__PURE__ */ new Map();
  teamKeys.forEach((k) => keepByKey.set(k, []));
  groups.forEach((grp) => {
    const stamped = grp.filter((e) => e.stamp).sort((a, b) => Number(b.v.updatedAt || 0) - Number(a.v.updatedAt || 0));
    const months = Array.from(new Set(grp.map((e) => e.key))).sort();
    const target = stamped[0]?.stamp || (months.length > 1 ? months[0] : grp.find((e) => e.idHome)?.idHome || months[0]);
    const alreadyThere = grp.filter((e) => e.key === target);
    const elsewhere = grp.filter((e) => e.key !== target);
    alreadyThere.forEach((e, idx) => {
      if (idx > 0 && alreadyThere.slice(0, idx).some((o) => o.v.id && o.v.id === e.v.id)) return;
      keepByKey.get(e.key).push(e.v);
    });
    let movedOne = alreadyThere.length > 0;
    elsewhere.forEach((e) => {
      if (movedOne) {
        fixes.push({ fromKey: e.key, toKey: target, voucher: e.v, action: "DUPLICATE" });
        return;
      }
      movedOne = true;
      const ty = Number(target.slice(0, 4));
      const tm = Number(target.slice(5, 7));
      const moved = {
        ...e.v,
        periodMonth: formatTeamVoucherPeriodMonth(ty, tm),
        paymentDate: correctedTeamVoucherDate(e.v, ty, tm)
      };
      const list = addToKey.get(target) || [];
      list.push(moved);
      addToKey.set(target, list);
      fixes.push({ fromKey: e.key, toKey: target, voucher: e.v, action: "MOVE" });
    });
  });
  if (fixes.length === 0) {
    const plan2 = { records, fixes };
    placementCache.set(records, plan2);
    return plan2;
  }
  const next = { ...records };
  const touched = /* @__PURE__ */ new Set([...fixes.map((f) => f.fromKey), ...addToKey.keys()]);
  touched.forEach((key) => {
    const original = records[key];
    const kept = keepByKey.get(key) || [];
    const ordered = original && Array.isArray(original.teamVouchers) ? original.teamVouchers.filter((v) => kept.includes(v)) : [];
    const added = addToKey.get(key) || [];
    const vouchers = [...ordered, ...added].map((v, i) => added.includes(v) ? { ...v, orderIndex: i + 1 } : v);
    const base = original || {
      periodKey: key,
      periodLabel: `L\u01B0\u01A1ng T\u1ED5 \u0110\u1ED9i Th\xE1ng ${key.slice(5, 7)}/${key.slice(0, 4)}`,
      cycleType: "TEAM",
      dailyRate: 0,
      overtimeHours: 0,
      overtimePay: 0,
      mealAllowance: 0,
      travelSafetyAllowance: 0,
      hasTaxCommitment: true,
      weeklyTimesheet: [],
      updatedAt: Date.now()
    };
    next[key] = withTeamVoucherTotals({ ...base, periodKey: key }, vouchers);
  });
  const plan = { records: next, fixes };
  placementCache.set(records, plan);
  placementCache.set(next, { records: next, fixes: [] });
  return plan;
}
function relocateMisplacedTeamVouchers(records) {
  if (!records) return {};
  return planTeamVoucherPlacement(records).records;
}
function archiveTeamVouchersInPeriodRecords(records, fallbackWorker) {
  if (!records) return {};
  const result = { ...records };
  Object.entries(records).forEach(([key, rec]) => {
    if (!rec) return;
    const match = key.match(/^(\d{4}-\d{2})_MONTH$/);
    if (!match) return;
    const isLegacyTeamRec = rec.cycleType === "TEAM" || Array.isArray(rec.teamVouchers) && rec.teamVouchers.length > 0;
    if (!isLegacyTeamRec) return;
    const teamKey = `${match[1]}_TEAM`;
    const legacyVouchers = extractTeamPeriodVouchers(rec, fallbackWorker);
    const existingTeamRec = result[teamKey];
    const existingTeamVouchers = existingTeamRec ? extractTeamPeriodVouchers(existingTeamRec, fallbackWorker) : [];
    if (!existingTeamRec && legacyVouchers.length > 0) {
      result[teamKey] = {
        ...rec,
        periodKey: teamKey,
        cycleType: "TEAM",
        dailyRate: 0,
        teamVouchers: legacyVouchers
      };
    } else if (existingTeamRec && existingTeamVouchers.length === 0 && legacyVouchers.length > 0 && !Array.isArray(existingTeamRec.teamVouchers)) {
      result[teamKey] = {
        ...existingTeamRec,
        ...rec,
        periodKey: teamKey,
        cycleType: "TEAM",
        dailyRate: 0,
        teamVouchers: legacyVouchers
      };
    }
  });
  return relocateMisplacedTeamVouchers(result);
}
function getTeamWorkerVouchersForMonth(worker, month, year) {
  if (!worker) return [];
  const teamKey = getTeamHistoryPeriodKey(year, month);
  const teamRec = relocateMisplacedTeamVouchers(worker.periodRecords)[teamKey];
  if (teamRec !== void 0) {
    return extractTeamPeriodVouchers(teamRec, worker);
  }
  const monthKey = `${year}-${String(month).padStart(2, "0")}_MONTH`;
  const rec = worker.periodRecords?.[monthKey];
  if (rec && (rec.cycleType === "TEAM" || Array.isArray(rec.teamVouchers) && rec.teamVouchers.length > 0)) {
    return extractTeamPeriodVouchers(rec, worker);
  }
  return [];
}
function recomputeSeasonalWorkerPayroll(worker) {
  const isTeamCycle = worker.payrollCycleType === "TEAM";
  if (isTeamCycle && !worker.activeVoucherId && Array.isArray(worker.teamVouchers)) {
    if (worker.teamVouchers.length === 0) {
      const adv = Math.max(0, worker.advancePayment || 0);
      return {
        ...worker,
        dailyRate: 0,
        actualWorkDays: 0,
        salaryByDays: 0,
        overtimeHours: 0,
        overtimePay: 0,
        mealAllowance: 0,
        travelSafetyAllowance: 0,
        otherBonus: 0,
        totalIncome: 0,
        personalIncomeTax: 0,
        advancePayment: adv,
        totalDeductions: adv,
        netSalary: 0,
        selectedForAttendance: false
      };
    }
    const normalized = worker.teamVouchers.map(
      (v, idx) => normalizeSingleTeamVoucher(v, worker, idx + 1)
    );
    const sumSal = normalized.reduce((s2, v) => s2 + (v.salaryByDays || 0), 0);
    const sumBonus = normalized.reduce((s2, v) => s2 + (v.otherBonus || 0), 0);
    const sumInc = normalized.reduce((s2, v) => s2 + (v.totalIncome || 0), 0);
    const sumTax = normalized.reduce((s2, v) => s2 + (v.personalIncomeTax || 0), 0);
    const sumVoucherAdv = normalized.reduce((s2, v) => s2 + (v.advancePayment || 0), 0);
    const effectiveAdv = Math.max(sumVoucherAdv, Math.max(0, worker.advancePayment || 0));
    const totalDed = sumTax + effectiveAdv;
    const latest = normalized[normalized.length - 1];
    return {
      ...worker,
      project: latest?.project || worker.project,
      paymentDate: latest?.paymentDate || worker.paymentDate,
      dailyRate: 0,
      actualWorkDays: 1,
      salaryByDays: sumSal,
      overtimeHours: 0,
      overtimePay: 0,
      mealAllowance: 0,
      travelSafetyAllowance: 0,
      otherBonus: sumBonus,
      totalIncome: sumInc,
      personalIncomeTax: sumTax,
      advancePayment: effectiveAdv,
      totalDeductions: totalDed,
      netSalary: Math.max(0, sumInc - totalDed),
      teamVouchers: normalized,
      selectedForAttendance: true
    };
  }
  const dailyRate = isTeamCycle ? 0 : Math.max(0, worker.dailyRate || 0);
  const actualWorkDays = Math.max(0, worker.actualWorkDays || 0);
  const overtimeHours = isTeamCycle ? 0 : Math.max(0, worker.overtimeHours || 0);
  const advancePayment = Math.max(0, worker.advancePayment || 0);
  const mealAllowance = isTeamCycle ? 0 : Math.max(0, worker.mealAllowance || 0);
  const travelSafetyAllowance = isTeamCycle ? 0 : Math.max(0, worker.travelSafetyAllowance || 0);
  const otherBonus = Math.max(0, worker.otherBonus || 0);
  const directTeamSalary = isTeamCycle ? Math.max(0, Math.round(Number(worker.salaryByDays || worker.dailyRate || 0))) : 0;
  const hasParticipated = isTeamCycle ? directTeamSalary > 0 || Boolean(worker.selectedForAttendance && actualWorkDays > 0) : actualWorkDays > 0 || overtimeHours > 0;
  if (!hasParticipated) {
    return {
      ...worker,
      dailyRate: isTeamCycle ? 0 : dailyRate,
      actualWorkDays: 0,
      salaryByDays: 0,
      overtimeHours: 0,
      overtimePay: 0,
      mealAllowance,
      travelSafetyAllowance,
      otherBonus,
      totalIncome: 0,
      personalIncomeTax: 0,
      advancePayment,
      totalDeductions: advancePayment,
      netSalary: 0
    };
  }
  const salaryByDays = isTeamCycle ? directTeamSalary : Math.round(dailyRate * actualWorkDays);
  const hourlyRate = dailyRate / 8;
  const overtimePay = isTeamCycle ? 0 : Math.round(hourlyRate * overtimeHours * 1.5);
  const totalIncome = salaryByDays + overtimePay + mealAllowance + travelSafetyAllowance + otherBonus;
  let personalIncomeTax = 0;
  if (!worker.hasTaxCommitment && totalIncome >= 2e6) {
    personalIncomeTax = Math.round(totalIncome * 0.1);
  }
  const totalDeductions = personalIncomeTax + advancePayment;
  const netSalary = Math.max(0, totalIncome - totalDeductions);
  return {
    ...worker,
    dailyRate: isTeamCycle ? 0 : dailyRate,
    actualWorkDays: isTeamCycle ? salaryByDays > 0 ? 1 : 0 : actualWorkDays,
    salaryByDays,
    overtimeHours,
    overtimePay,
    mealAllowance,
    travelSafetyAllowance,
    otherBonus,
    totalIncome,
    personalIncomeTax,
    advancePayment,
    totalDeductions,
    netSalary
  };
}
function getUnifiedWorkerDailyRate(worker) {
  if (!worker || worker.payrollCycleType === "TEAM") {
    return 0;
  }
  if (worker.dailyRateUpdatedAt !== void 0 && typeof worker.dailyRate === "number") {
    return Math.max(0, worker.dailyRate);
  }
  if (typeof worker.dailyRate === "number" && worker.dailyRate > 0) {
    return worker.dailyRate;
  }
  if (worker.periodRecords) {
    for (const rec of Object.values(worker.periodRecords)) {
      if (rec && rec.cycleType !== "TEAM" && rec.dailyRate && rec.dailyRate > 0) {
        return rec.dailyRate;
      }
    }
  }
  return 0;
}
var LEGACY_MOCK_WORKER_CODES = /* @__PURE__ */ new Set([
  "PNC-TV01",
  "PNC-TV02",
  "PNC-TV03",
  "PNC-TV04",
  "PNC-TV05",
  "PNC-TV06",
  "PNC-TV07",
  "PNC-TV08",
  "PNC-TV09",
  "PNC-TV10",
  "PNC-TV11",
  "PNC-TV12"
]);
function sanitizeLegacySeasonalAllowances(worker) {
  if (!worker || worker.payrollCycleType === "TEAM") return worker;
  if (worker.allowanceUpdatedAt) return worker;
  const isLegacySlot = LEGACY_MOCK_WORKER_CODES.has(String(worker.code || "").trim());
  const pRecs = worker.periodRecords || {};
  const hasZeroSubPeriod = Object.entries(pRecs).some(
    ([k, r]) => r && (k.includes("_W") || k.includes("_BI")) && Number(r.mealAllowance || 0) === 0 && Number(r.travelSafetyAllowance || 0) === 0 && Number(r.otherBonus || 0) === 0
  );
  const hasAutoMealOnly = Number(worker.mealAllowance || 0) > 0 && Number(worker.mealAllowance || 0) % 3e4 === 0 && Number(worker.travelSafetyAllowance || 0) === 0 && Number(worker.otherBonus || 0) === 0;
  if (!isLegacySlot && !hasZeroSubPeriod && !hasAutoMealOnly) {
    return worker;
  }
  const cleanedRecords = {};
  Object.entries(pRecs).forEach(([k, r]) => {
    if (!r) return;
    if (isTeamPeriodKey(k) || r.cycleType === "TEAM") {
      cleanedRecords[k] = r;
      return;
    }
    const sal = Number(r.salaryByDays || 0);
    const otPay = Number(r.overtimePay || 0);
    const totInc = sal + otPay;
    const hasTax = r.hasTaxCommitment ?? worker.hasTaxCommitment ?? true;
    const tax = !hasTax && totInc >= 2e6 ? Math.round(totInc * 0.1) : 0;
    const adv = Number(r.advancePayment || 0);
    const totDed = tax + adv;
    cleanedRecords[k] = {
      ...r,
      mealAllowance: 0,
      travelSafetyAllowance: 0,
      otherBonus: 0,
      totalIncome: totInc,
      personalIncomeTax: tax,
      totalDeductions: totDed,
      netSalary: Math.max(0, totInc - totDed)
    };
  });
  return {
    ...worker,
    mealAllowance: 0,
    travelSafetyAllowance: 0,
    otherBonus: 0,
    periodRecords: cleanedRecords
  };
}
function syncPeriodRecordsDailyRate(records, unifiedRate, isTeamWorker = false, configuredAllowances) {
  if (!records) return {};
  const archivedRecords = archiveTeamVouchersInPeriodRecords(records);
  const result = {};
  Object.keys(archivedRecords).forEach((key) => {
    const rec = archivedRecords[key];
    if (!rec) return;
    const isTeamRec = isTeamPeriodKey(key) || rec.cycleType === "TEAM" || isTeamWorker && key.endsWith("_MONTH");
    if (isTeamRec) {
      if (Array.isArray(rec.teamVouchers)) {
        const vouchers = rec.teamVouchers.map(
          (v, idx) => normalizeSingleTeamVoucher(v, { hasTaxCommitment: rec.hasTaxCommitment ?? true }, idx + 1)
        );
        const hasV = vouchers.length > 0;
        const sSal = vouchers.reduce((s2, v) => s2 + (v.salaryByDays || 0), 0);
        const sBon = vouchers.reduce((s2, v) => s2 + (v.otherBonus || 0), 0);
        const sInc = vouchers.reduce((s2, v) => s2 + (v.totalIncome || 0), 0);
        const sTax = vouchers.reduce((s2, v) => s2 + (v.personalIncomeTax || 0), 0);
        const sAdv = vouchers.reduce((s2, v) => s2 + (v.advancePayment || 0), 0);
        const sDed = vouchers.reduce((s2, v) => s2 + (v.totalDeductions || 0), 0);
        const sNet = vouchers.reduce((s2, v) => s2 + (v.netSalary || 0), 0);
        const latestV = hasV ? vouchers[vouchers.length - 1] : void 0;
        result[key] = {
          ...rec,
          cycleType: "TEAM",
          isRecorded: hasV,
          project: latestV?.project || rec.project,
          paymentDate: latestV?.paymentDate || rec.paymentDate,
          dailyRate: 0,
          actualWorkDays: hasV ? 1 : 0,
          salaryByDays: sSal,
          overtimePay: 0,
          mealAllowance: 0,
          travelSafetyAllowance: 0,
          otherBonus: sBon,
          totalIncome: sInc,
          personalIncomeTax: sTax,
          advancePayment: sAdv,
          totalDeductions: sDed,
          netSalary: sNet,
          teamVouchers: vouchers
        };
        return;
      }
      const legacyTeamSalary = rec.salaryByDays !== void 0 && rec.salaryByDays > 0 ? Number(rec.salaryByDays) : Number(rec.dailyRate || 0);
      const workDays2 = legacyTeamSalary > 0 && (Number(rec.actualWorkDays || 0) > 0 || rec.isRecorded) ? 1 : 0;
      const salaryByDays2 = workDays2 > 0 ? Math.round(legacyTeamSalary) : 0;
      const otherBonus2 = Number(rec.mealAllowance || 0) + Number(rec.travelSafetyAllowance || 0) + Number(rec.otherBonus || 0);
      const totalIncome2 = salaryByDays2 + otherBonus2;
      const hasTaxCommitment2 = rec.hasTaxCommitment ?? true;
      const personalIncomeTax2 = !hasTaxCommitment2 && totalIncome2 >= 2e6 ? Math.round(totalIncome2 * 0.1) : 0;
      const advancePayment2 = Number(rec.advancePayment || 0);
      const totalDeductions2 = personalIncomeTax2 + advancePayment2;
      result[key] = {
        ...rec,
        cycleType: "TEAM",
        dailyRate: 0,
        actualWorkDays: workDays2,
        salaryByDays: salaryByDays2,
        overtimeHours: 0,
        overtimePay: 0,
        mealAllowance: 0,
        travelSafetyAllowance: 0,
        otherBonus: otherBonus2,
        totalIncome: totalIncome2,
        personalIncomeTax: personalIncomeTax2,
        totalDeductions: totalDeductions2,
        netSalary: Math.max(0, totalIncome2 - totalDeductions2)
      };
      return;
    }
    const rate = typeof unifiedRate === "number" && unifiedRate > 0 ? unifiedRate : rec.dailyRate || 0;
    const workDays = Number(rec.actualWorkDays || 0);
    const otHours = Number(rec.overtimeHours || 0);
    const hasActivity = workDays > 0 || otHours > 0;
    const salaryByDays = Math.round(rate * workDays);
    const hourlyRate = rate / 8;
    const overtimePay = Math.round(hourlyRate * otHours * 1.5);
    const mealAllowance = hasActivity ? Number(configuredAllowances ? configuredAllowances.mealAllowance : rec.mealAllowance || 0) : 0;
    const travelSafetyAllowance = hasActivity ? Number(configuredAllowances ? configuredAllowances.travelSafetyAllowance : rec.travelSafetyAllowance || 0) : 0;
    const otherBonus = hasActivity ? Number(configuredAllowances ? configuredAllowances.otherBonus : rec.otherBonus || 0) : 0;
    const totalIncome = salaryByDays + overtimePay + mealAllowance + travelSafetyAllowance + otherBonus;
    const hasTaxCommitment = rec.hasTaxCommitment ?? true;
    const personalIncomeTax = !hasTaxCommitment && totalIncome >= 2e6 ? Math.round(totalIncome * 0.1) : 0;
    const advancePayment = Number(rec.advancePayment || 0);
    const totalDeductions = personalIncomeTax + advancePayment;
    const netSalary = totalIncome - totalDeductions;
    result[key] = {
      ...rec,
      dailyRate: rate,
      salaryByDays,
      overtimePay,
      mealAllowance,
      travelSafetyAllowance,
      otherBonus,
      totalIncome,
      personalIncomeTax,
      totalDeductions,
      netSalary
    };
  });
  return result;
}
var CLEANED_PHANTOM_SEASONAL_TIMESTAMP = "2026-11-10T00:00:00.000Z";
var CLEANED_PHANTOM_SEASONAL_EPOCH = 17942688e5;
function isPhantomAutoSeasonalRecord(rec) {
  if (!rec || typeof rec !== "object") return false;
  const ts = String(rec.lastSubmittedAt || rec.updated_at || "");
  if (ts === "2026-09-01T00:00:00.000Z" || ts === "2026-10-01T00:00:00.000Z") {
    return true;
  }
  if (rec.submittedBy === "WORKER" || rec.submittedBy === "MANUAL_USER" || rec.submittedBy === "FOREMAN") {
    return false;
  }
  const daysObj = rec.days || rec.attendance_data;
  if (!daysObj || typeof daysObj !== "object" || Array.isArray(daysObj)) {
    return false;
  }
  const activeDayNums = [];
  let allMissingUpdatedAt = true;
  let totalOt = 0;
  Object.entries(daysObj).forEach(([k, val]) => {
    const dNum = Number(k);
    if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31 || !val || typeof val !== "object") return;
    const wUnits = Number(val.workUnits || 0);
    const ot = Number(val.otHours || 0);
    if (wUnits > 0 || ot > 0) {
      activeDayNums.push(dNum);
      totalOt += ot;
      if (val.updatedAt) {
        allMissingUpdatedAt = false;
      }
    }
  });
  if (activeDayNums.length < 22) {
    return false;
  }
  if (!allMissingUpdatedAt || totalOt > 0) {
    return false;
  }
  let consecutiveFromDay1 = true;
  for (let d = 1; d <= 22; d++) {
    if (Number(daysObj[d]?.workUnits || 0) < 1) {
      consecutiveFromDay1 = false;
      break;
    }
  }
  const tailEmpty = Number(daysObj[28]?.workUnits || 0) === 0 && Number(daysObj[29]?.workUnits || 0) === 0 && Number(daysObj[30]?.workUnits || 0) === 0;
  if (consecutiveFromDay1 && tailEmpty) {
    return true;
  }
  return false;
}
function isPhantomAutoSeasonalPeriodRecord(pRec) {
  if (!pRec || typeof pRec !== "object" || pRec.cycleType === "TEAM") return false;
  if (pRec.updatedAt || Number(pRec.overtimeHours || 0) > 0) return false;
  const workDays = Number(pRec.actualWorkDays || 0);
  if (workDays < 22) return false;
  if (Array.isArray(pRec.weeklyTimesheet) && pRec.weeklyTimesheet.length >= 28) {
    let consecutive22 = true;
    for (let i = 0; i < 22; i++) {
      if (Number(pRec.weeklyTimesheet[i]?.workUnits || 0) < 1) {
        consecutive22 = false;
        break;
      }
    }
    const tailZero = Number(pRec.weeklyTimesheet[27]?.workUnits || 0) === 0 && Number(pRec.weeklyTimesheet[28]?.workUnits || 0) === 0 && Number(pRec.weeklyTimesheet[29]?.workUnits || 0) === 0;
    if (consecutive22 && tailZero) return true;
  }
  return false;
}
function isGenuineSeasonalMonthRecord(mRec) {
  if (!mRec || typeof mRec !== "object") return false;
  const ts = String(mRec.lastSubmittedAt || "");
  if (ts === "2026-09-01T00:00:00.000Z" || ts === "2026-10-01T00:00:00.000Z") return false;
  if (!mRec.days || typeof mRec.days !== "object") return false;
  const dayEntries = Object.values(mRec.days);
  if (dayEntries.length === 0) return false;
  if (mRec.submittedBy === "WORKER" || mRec.submittedBy === "MANUAL_USER" || mRec.submittedBy === "FOREMAN") {
    return true;
  }
  return dayEntries.some(
    (d) => d && typeof d === "object" && (Boolean(d.updatedAt) || Number(d.otHours || 0) > 0 || Boolean(d.statusType))
  );
}
function sanitizeSeasonalWorkerAttendance(rawWorker) {
  const worker = sanitizeLegacySeasonalAllowances(rawWorker);
  if (!worker || worker.payrollCycleType === "TEAM") return worker;
  const rawMonthly = worker.monthlyAttendance || {};
  const rawPeriods = worker.periodRecords || {};
  const cleanedMonthly = { ...rawMonthly };
  const cleanedPeriods = { ...rawPeriods };
  const phantomMonths = /* @__PURE__ */ new Set();
  const genuineMonths = /* @__PURE__ */ new Set();
  Object.entries(rawMonthly).forEach(([mKey, mRec]) => {
    if (!mRec) return;
    if (isPhantomAutoSeasonalRecord(mRec)) {
      phantomMonths.add(mKey);
    } else if (isGenuineSeasonalMonthRecord(mRec)) {
      genuineMonths.add(mKey);
    } else if (!mRec.days || Object.keys(mRec.days).length === 0) {
      if (Number(mRec.totalWorkDays || 0) > 0 || Number(mRec.totalOtHours || 0) > 0) {
        phantomMonths.add(mKey);
      }
    }
  });
  Object.entries(rawPeriods).forEach(([pKey, pRec]) => {
    if (!pRec || pRec.cycleType === "TEAM") return;
    const match = pKey.match(/^(\d{4}-\d{2})_(.+)$/);
    if (!match) return;
    const mKey = match[1];
    const suffix = match[2];
    if (genuineMonths.has(mKey)) return;
    if ((suffix === "MONTH" || suffix === "M1") && isPhantomAutoSeasonalPeriodRecord(pRec)) {
      phantomMonths.add(mKey);
    }
  });
  if (phantomMonths.size === 0) {
    return worker;
  }
  phantomMonths.forEach((mKey) => {
    const parts = mKey.split("-");
    const yNum = Number(parts[0]) || 2026;
    const mNum = Number(parts[1]) || 10;
    const subKeys = Object.keys(cleanedPeriods).filter(
      (k) => k.startsWith(`${mKey}_W`) || k.startsWith(`${mKey}_BI`)
    );
    const allSubArePhantom = subKeys.length === 0 || subKeys.every((sk) => {
      const sr = cleanedPeriods[sk];
      if (!sr || !sr.isRecorded || Number(sr.actualWorkDays || 0) === 0 && Number(sr.overtimeHours || 0) === 0) {
        return true;
      }
      if (!sr.updatedAt) return true;
      if (sk.includes("_W") && Number(sr.actualWorkDays || 0) >= 7 && Number(sr.overtimeHours || 0) === 0) {
        return true;
      }
      return false;
    });
    if (allSubArePhantom) {
      cleanedMonthly[mKey] = {
        monthKey: mKey,
        month: mNum,
        year: yNum,
        totalWorkDays: 0,
        totalOtHours: 0,
        days: {},
        lastSubmittedAt: CLEANED_PHANTOM_SEASONAL_TIMESTAMP,
        submittedBy: "ADMIN"
      };
      Object.keys(cleanedPeriods).forEach((pk) => {
        if (pk.startsWith(`${mKey}_`) && cleanedPeriods[pk]?.cycleType !== "TEAM") {
          cleanedPeriods[pk] = {
            ...cleanedPeriods[pk],
            isRecorded: false,
            actualWorkDays: 0,
            salaryByDays: 0,
            overtimeHours: 0,
            overtimePay: 0,
            mealAllowance: 0,
            travelSafetyAllowance: 0,
            otherBonus: 0,
            totalIncome: 0,
            personalIncomeTax: 0,
            netSalary: 0,
            weeklyTimesheet: (cleanedPeriods[pk].weeklyTimesheet || []).map((d) => ({
              ...d,
              workUnits: 0,
              otHours: 0,
              note: d.dayOfWeek === "CN" ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ngh\u1EC9 ca"
            })),
            updatedAt: CLEANED_PHANTOM_SEASONAL_EPOCH
          };
        }
      });
    }
  });
  const curMKey = `${worker.attendanceYear || 2026}-${String(worker.attendanceMonth || 10).padStart(2, "0")}`;
  const isCurMonthCleaned = phantomMonths.has(curMKey) && cleanedMonthly[curMKey] && Number(cleanedMonthly[curMKey].totalWorkDays || 0) === 0;
  return {
    ...worker,
    ...isCurMonthCleaned ? {
      actualWorkDays: 0,
      overtimeHours: 0,
      salaryByDays: 0,
      overtimePay: 0,
      totalIncome: 0,
      personalIncomeTax: 0,
      netSalary: 0,
      selectedForAttendance: false
    } : {},
    monthlyAttendance: cleanedMonthly,
    periodRecords: cleanedPeriods
  };
}
function syncSeasonalWorkerForMonth(rawWorker, month, year) {
  const worker = sanitizeSeasonalWorkerAttendance(rawWorker);
  const mStr = String(month).padStart(2, "0");
  const monthKey = `${year}-${mStr}`;
  const monthPeriodKey = `${monthKey}_MONTH`;
  const monthRec = worker.monthlyAttendance?.[monthKey];
  const effectiveRate = getUnifiedWorkerDailyRate(worker);
  if (worker.payrollCycleType === "TEAM") {
    const archivedRecords = archiveTeamVouchersInPeriodRecords(worker.periodRecords, worker);
    const teamPeriodKey = getTeamHistoryPeriodKey(year, month);
    const teamRec = archivedRecords[teamPeriodKey] || archivedRecords[monthPeriodKey];
    const mPeriodOption2 = getMonthlyPeriodForMonth(year, month)[0];
    const emptySheet2 = createEmptyTimesheetForPeriod(mPeriodOption2);
    const vouchers = getTeamWorkerVouchersForMonth({ ...worker, periodRecords: archivedRecords }, month, year);
    if (vouchers.length > 0) {
      const sumSalary = vouchers.reduce((s2, v) => s2 + (v.salaryByDays || 0), 0);
      const sumBonus = vouchers.reduce((s2, v) => s2 + (v.otherBonus || 0), 0);
      const sumAdvance = vouchers.reduce((s2, v) => s2 + (v.advancePayment || 0), 0);
      const latestVoucher = vouchers[vouchers.length - 1];
      return recomputeSeasonalWorkerPayroll({
        ...worker,
        project: latestVoucher.project || teamRec?.project || worker.project,
        paymentDate: latestVoucher.paymentDate || teamRec?.paymentDate || worker.paymentDate,
        dailyRate: 0,
        salaryByDays: sumSalary,
        attendanceMonth: month,
        attendanceYear: year,
        currentPeriodKey: monthPeriodKey,
        currentWeekId: mPeriodOption2.id,
        currentWeekLabel: mPeriodOption2.label,
        weeklyTimesheet: teamRec?.weeklyTimesheet || emptySheet2,
        actualWorkDays: 1,
        overtimeHours: 0,
        mealAllowance: 0,
        travelSafetyAllowance: 0,
        otherBonus: sumBonus,
        advancePayment: sumAdvance,
        hasTaxCommitment: teamRec?.hasTaxCommitment ?? worker.hasTaxCommitment,
        notes: latestVoucher.notes ?? teamRec?.notes ?? worker.notes,
        selectedForAttendance: true,
        teamVouchers: vouchers,
        periodRecords: archivedRecords
      });
    }
    return recomputeSeasonalWorkerPayroll({
      ...worker,
      dailyRate: 0,
      salaryByDays: 0,
      attendanceMonth: month,
      attendanceYear: year,
      currentPeriodKey: monthPeriodKey,
      currentWeekId: mPeriodOption2.id,
      currentWeekLabel: mPeriodOption2.label,
      weeklyTimesheet: emptySheet2,
      actualWorkDays: 0,
      overtimeHours: 0,
      mealAllowance: 0,
      travelSafetyAllowance: 0,
      otherBonus: 0,
      advancePayment: 0,
      selectedForAttendance: false,
      teamVouchers: [],
      periodRecords: archivedRecords
    });
  }
  const configuredAllowances = {
    mealAllowance: Math.max(0, Number(worker.mealAllowance || 0)),
    travelSafetyAllowance: Math.max(0, Number(worker.travelSafetyAllowance || 0)),
    otherBonus: Math.max(0, Number(worker.otherBonus || 0))
  };
  const archivedNonTeamRecords = archiveTeamVouchersInPeriodRecords(worker.periodRecords, worker);
  const syncedRecords = syncPeriodRecordsDailyRate(
    archivedNonTeamRecords,
    effectiveRate,
    false,
    configuredAllowances
  );
  if (monthRec && monthRec.days) {
    const dayKeys = Object.keys(monthRec.days);
    if (dayKeys.length === 0 && Number(monthRec.totalWorkDays || 0) === 0 && Number(monthRec.totalOtHours || 0) === 0) {
      const mPeriodOption2 = getMonthlyPeriodForMonth(year, month)[0];
      const emptySheet2 = createEmptyTimesheetForPeriod(mPeriodOption2);
      const existingPeriodRec = syncedRecords[monthPeriodKey];
      const recomputedZero = recomputeSeasonalWorkerPayroll({
        ...worker,
        dailyRate: effectiveRate,
        actualWorkDays: 0,
        overtimeHours: 0,
        mealAllowance: configuredAllowances.mealAllowance,
        travelSafetyAllowance: configuredAllowances.travelSafetyAllowance,
        otherBonus: configuredAllowances.otherBonus,
        selectedForAttendance: false
      });
      const clearedPeriodRecords = { ...syncedRecords };
      ["W1", "W2", "W3", "W4", "W5", "W6", "BI1", "BI2", "M1", "MONTH"].forEach((suffix) => {
        const pid = `${monthKey}_${suffix}`;
        if (clearedPeriodRecords[pid] && clearedPeriodRecords[pid].cycleType !== "TEAM") {
          clearedPeriodRecords[pid] = {
            ...clearedPeriodRecords[pid],
            isRecorded: false,
            actualWorkDays: 0,
            salaryByDays: 0,
            overtimeHours: 0,
            overtimePay: 0,
            mealAllowance: 0,
            travelSafetyAllowance: 0,
            otherBonus: 0,
            totalIncome: 0,
            personalIncomeTax: 0,
            netSalary: 0
          };
        }
      });
      clearedPeriodRecords[monthPeriodKey] = {
        periodKey: monthPeriodKey,
        periodLabel: mPeriodOption2.label,
        cycleType: "1_MONTH",
        isRecorded: false,
        dailyRate: effectiveRate,
        actualWorkDays: 0,
        salaryByDays: 0,
        overtimeHours: 0,
        overtimePay: 0,
        mealAllowance: 0,
        travelSafetyAllowance: 0,
        otherBonus: 0,
        totalIncome: 0,
        hasTaxCommitment: recomputedZero.hasTaxCommitment,
        personalIncomeTax: 0,
        advancePayment: recomputedZero.advancePayment,
        totalDeductions: recomputedZero.totalDeductions,
        netSalary: 0,
        weeklyTimesheet: emptySheet2,
        notes: existingPeriodRec?.notes || worker.notes
      };
      return {
        ...recomputedZero,
        dailyRate: effectiveRate,
        attendanceMonth: month,
        attendanceYear: year,
        weeklyTimesheet: emptySheet2,
        selectedForAttendance: false,
        monthlyAttendance: {
          ...worker.monthlyAttendance || {},
          [monthKey]: {
            ...monthRec,
            totalWorkDays: 0,
            totalOtHours: 0,
            days: {}
          }
        },
        periodRecords: clearedPeriodRecords
      };
    }
    if (dayKeys.length > 0) {
      let totalWork = 0;
      let totalOt = 0;
      Object.values(monthRec.days).forEach((d) => {
        if (!d) return;
        const st = d.statusType;
        const units = Number(d.workUnits || 0);
        if (st === "LATE") {
          totalWork += units > 0 ? units : 1;
        } else if (st !== "ABSENT" && st !== "LEAVE" && units > 0) {
          totalWork += units;
        }
        totalOt += Number(d.otHours || 0);
      });
      const roundedWork = Math.round(totalWork * 10) / 10;
      const roundedOt = Math.round(totalOt * 10) / 10;
      const isParticipating = roundedWork > 0 || roundedOt > 0;
      const allSubPeriods = [
        ...getPayrollPeriods(year, month, "1_WEEK"),
        ...getBiWeeklyPeriodsForMonth(year, month)
      ];
      const nextSyncedRecords = { ...syncedRecords };
      allSubPeriods.forEach((pOpt) => {
        let pDays = 0;
        let pOt = 0;
        const pSheet = pOpt.dates.map((dateStr) => {
          const { dayOfWeek, dayName, isSunday } = getDayOfWeekInfo(dateStr, year, month);
          const d = getMonthlyDayDetailForDate(worker.monthlyAttendance, dateStr, year, month, false);
          const wUnits = d && d.statusType !== "ABSENT" && d.statusType !== "LEAVE" && d.statusType !== "OT_ONLY" ? d.statusType === "LATE" ? Number(d.workUnits || 0) > 0 ? Number(d.workUnits) : 1 : Number(d.workUnits || 0) : 0;
          const ot = d && d.statusType !== "LEAVE" ? Number(d.otHours || 0) : 0;
          pDays += wUnits;
          pOt += ot;
          return {
            dayOfWeek,
            dayName,
            dateLabel: dateStr,
            workUnits: wUnits,
            otHours: ot,
            shiftType: d?.shiftType || "DAY",
            note: d?.note || (wUnits > 0 ? "Thi c\xF4ng b\xECnh th\u01B0\u1EDDng" : isSunday ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ngh\u1EC9 ca")
          };
        });
        const rDays = Math.round(pDays * 10) / 10;
        const rOt = Math.round(pOt * 10) / 10;
        const pRecorded = rDays > 0 || rOt > 0;
        const prevSubRec = nextSyncedRecords[pOpt.periodKey];
        const salByDays = pRecorded ? Math.round(effectiveRate * rDays) : 0;
        const otPay = pRecorded ? Math.round(effectiveRate / 8 * rOt * 1.5) : 0;
        const meal = pRecorded ? configuredAllowances.mealAllowance : 0;
        const travel = pRecorded ? configuredAllowances.travelSafetyAllowance : 0;
        const bonus = pRecorded ? configuredAllowances.otherBonus : 0;
        const totInc = pRecorded ? salByDays + otPay + meal + travel + bonus : 0;
        const hasTax = prevSubRec?.hasTaxCommitment ?? worker.hasTaxCommitment ?? true;
        const tax = pRecorded && !hasTax && totInc >= 2e6 ? Math.round(totInc * 0.1) : 0;
        const adv = Number(prevSubRec?.advancePayment ?? worker.advancePayment ?? 0);
        const totDed = tax + adv;
        nextSyncedRecords[pOpt.periodKey] = {
          ...prevSubRec || {},
          periodKey: pOpt.periodKey,
          periodLabel: pOpt.label,
          cycleType: pOpt.cycleType,
          isRecorded: pRecorded,
          dailyRate: effectiveRate,
          actualWorkDays: rDays,
          salaryByDays: salByDays,
          overtimeHours: rOt,
          overtimePay: otPay,
          mealAllowance: meal,
          travelSafetyAllowance: travel,
          otherBonus: bonus,
          totalIncome: totInc,
          hasTaxCommitment: hasTax,
          personalIncomeTax: tax,
          advancePayment: adv,
          totalDeductions: totDed,
          netSalary: pRecorded ? Math.max(0, totInc - totDed) : 0,
          weeklyTimesheet: pSheet,
          notes: prevSubRec?.notes || worker.notes,
          updatedAt: prevSubRec?.updatedAt || (monthRec.lastSubmittedAt ? new Date(monthRec.lastSubmittedAt).getTime() : Date.now())
        };
      });
      const mPeriodOption2 = getMonthlyPeriodForMonth(year, month)[0];
      const sheetFromDays = mPeriodOption2.dates.map((dateStr) => {
        const dNum = parseInt(dateStr.split("/")[0], 10);
        const { dayOfWeek, dayName, isSunday } = getDayOfWeekInfo(dateStr, year, month);
        const dayDetail = monthRec.days[dNum];
        const wUnits = dayDetail && dayDetail.statusType !== "ABSENT" && dayDetail.statusType !== "LEAVE" ? dayDetail.statusType === "LATE" ? Number(dayDetail.workUnits || 0) > 0 ? Number(dayDetail.workUnits) : 1 : Number(dayDetail.workUnits || 0) : 0;
        const ot = dayDetail ? Number(dayDetail.otHours || 0) : 0;
        return {
          dayOfWeek,
          dayName,
          dateLabel: dateStr,
          workUnits: wUnits,
          otHours: ot,
          shiftType: dayDetail?.shiftType || "DAY",
          note: dayDetail?.note || (wUnits > 0 ? "Thi c\xF4ng b\xECnh th\u01B0\u1EDDng" : isSunday ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ngh\u1EC9 ca")
        };
      });
      const existingPeriodRec = nextSyncedRecords[monthPeriodKey];
      const effectiveMeal = isParticipating ? configuredAllowances.mealAllowance : 0;
      const effectiveTravel = isParticipating ? configuredAllowances.travelSafetyAllowance : 0;
      const effectiveBonus = isParticipating ? configuredAllowances.otherBonus : 0;
      const effectiveAdvance = worker.advancePayment !== void 0 && worker.advancePayment > 0 ? worker.advancePayment : existingPeriodRec?.advancePayment || 0;
      const recomputed = recomputeSeasonalWorkerPayroll({
        ...worker,
        dailyRate: effectiveRate,
        actualWorkDays: roundedWork,
        overtimeHours: roundedOt,
        mealAllowance: effectiveMeal,
        travelSafetyAllowance: effectiveTravel,
        otherBonus: effectiveBonus,
        advancePayment: effectiveAdvance,
        selectedForAttendance: isParticipating
      });
      return {
        ...recomputed,
        dailyRate: effectiveRate,
        attendanceMonth: month,
        attendanceYear: year,
        weeklyTimesheet: sheetFromDays,
        selectedForAttendance: isParticipating,
        monthlyAttendance: {
          ...worker.monthlyAttendance || {},
          [monthKey]: {
            ...monthRec,
            totalWorkDays: roundedWork,
            totalOtHours: roundedOt
          }
        },
        periodRecords: {
          ...nextSyncedRecords,
          [monthPeriodKey]: {
            periodKey: monthPeriodKey,
            periodLabel: mPeriodOption2.label,
            cycleType: "1_MONTH",
            isRecorded: isParticipating,
            dailyRate: effectiveRate,
            actualWorkDays: recomputed.actualWorkDays,
            salaryByDays: recomputed.salaryByDays,
            overtimeHours: recomputed.overtimeHours,
            overtimePay: recomputed.overtimePay,
            mealAllowance: recomputed.mealAllowance,
            travelSafetyAllowance: recomputed.travelSafetyAllowance,
            otherBonus: recomputed.otherBonus,
            totalIncome: recomputed.totalIncome,
            hasTaxCommitment: recomputed.hasTaxCommitment,
            personalIncomeTax: recomputed.personalIncomeTax,
            advancePayment: recomputed.advancePayment,
            totalDeductions: recomputed.totalDeductions,
            netSalary: recomputed.netSalary,
            weeklyTimesheet: sheetFromDays,
            notes: existingPeriodRec?.notes || worker.notes,
            updatedAt: existingPeriodRec?.updatedAt || (monthRec.lastSubmittedAt ? new Date(monthRec.lastSubmittedAt).getTime() : Date.now())
          }
        }
      };
    }
  }
  const prefix = `${monthKey}_`;
  const matchingPeriodKeys = Object.keys(syncedRecords).filter((k) => k.startsWith(prefix));
  const mPeriodOption = getMonthlyPeriodForMonth(year, month)[0];
  if (matchingPeriodKeys.length > 0) {
    const weekKeys = matchingPeriodKeys.filter((k) => k.includes("_W"));
    const biKeys = matchingPeriodKeys.filter((k) => k.includes("_BI"));
    const subKeysToSum = weekKeys.length > 0 ? weekKeys : biKeys;
    if (subKeysToSum.length > 0) {
      const reconstructedDays = {};
      let sumDays = 0;
      let sumOt = 0;
      let sumAdv = 0;
      subKeysToSum.forEach((wk) => {
        const r = syncedRecords[wk];
        if (r && r.isRecorded && Array.isArray(r.weeklyTimesheet)) {
          sumAdv += Number(r.advancePayment || 0);
          r.weeklyTimesheet.forEach((dItem) => {
            if (!dItem?.dateLabel) return;
            const parts = dItem.dateLabel.split("/");
            const dNum = parseInt(parts[0], 10);
            const itemM = parts.length > 1 ? parseInt(parts[1], 10) : month;
            const wUnits = Number(dItem.workUnits || 0);
            const ot = Number(dItem.otHours || 0);
            if (itemM === month && !isNaN(dNum) && (wUnits > 0 || ot > 0)) {
              reconstructedDays[dNum] = {
                day: dNum,
                dateStr: `${String(dNum).padStart(2, "0")}/${mStr}/${year}`,
                workUnits: wUnits,
                otHours: ot,
                statusType: wUnits === 1 ? "FULL" : "HALF",
                location: worker.project || "",
                shiftType: dItem.shiftType || "DAY",
                otMultiplier: 1.5,
                note: dItem.note || "Thi c\xF4ng b\xECnh th\u01B0\u1EDDng",
                updatedAt: (/* @__PURE__ */ new Date()).toISOString()
              };
            }
          });
        }
      });
      Object.values(reconstructedDays).forEach((d) => {
        sumDays += Number(d.workUnits || 0);
        sumOt += Number(d.otHours || 0);
      });
      if (sumDays > 0 || sumOt > 0) {
        const roundedDays = Math.round(sumDays * 10) / 10;
        const sheetFromSub = mPeriodOption.dates.map((dateStr) => {
          const dNum = parseInt(dateStr.split("/")[0], 10);
          const { dayOfWeek, dayName, isSunday } = getDayOfWeekInfo(dateStr, year, month);
          const detail = reconstructedDays[dNum];
          return {
            dayOfWeek,
            dayName,
            dateLabel: dateStr,
            workUnits: detail ? Number(detail.workUnits || 0) : 0,
            otHours: detail ? Number(detail.otHours || 0) : 0,
            shiftType: detail?.shiftType || "DAY",
            note: detail?.note || (isSunday ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ngh\u1EC9 ca")
          };
        });
        return recomputeSeasonalWorkerPayroll({
          ...worker,
          dailyRate: effectiveRate,
          attendanceMonth: month,
          attendanceYear: year,
          weeklyTimesheet: sheetFromSub,
          actualWorkDays: roundedDays,
          overtimeHours: sumOt,
          mealAllowance: configuredAllowances.mealAllowance,
          travelSafetyAllowance: configuredAllowances.travelSafetyAllowance,
          otherBonus: configuredAllowances.otherBonus,
          advancePayment: sumAdv || worker.advancePayment,
          selectedForAttendance: true,
          periodRecords: syncedRecords,
          monthlyAttendance: {
            ...worker.monthlyAttendance || {},
            [monthKey]: {
              monthKey,
              month,
              year,
              totalWorkDays: roundedDays,
              totalOtHours: sumOt,
              days: reconstructedDays,
              lastSubmittedAt: (/* @__PURE__ */ new Date()).toISOString(),
              submittedBy: "ADMIN"
            }
          }
        });
      }
    }
  }
  const emptySheet = createEmptyTimesheetForPeriod(mPeriodOption);
  return recomputeSeasonalWorkerPayroll({
    ...worker,
    dailyRate: effectiveRate,
    attendanceMonth: month,
    attendanceYear: year,
    weeklyTimesheet: emptySheet,
    periodRecords: syncedRecords,
    actualWorkDays: 0,
    overtimeHours: 0,
    selectedForAttendance: false
  });
}
function resolveSeasonalCycleChoice(local, cloud) {
  if (!local || !cloud) return null;
  const lt = Number(local.cycleUpdatedAt || 0);
  const ct = Number(cloud.cycleUpdatedAt || 0);
  if (lt > ct && local.payrollCycleType) {
    return { payrollCycleType: local.payrollCycleType, cycleUpdatedAt: lt };
  }
  if (cloud.payrollCycleType) {
    return { payrollCycleType: cloud.payrollCycleType, cycleUpdatedAt: ct || void 0 };
  }
  return null;
}
function applyNewerCloudCycle(local, cloud) {
  const choice = resolveSeasonalCycleChoice(local, cloud);
  if (!choice) return local;
  const next = { ...local, payrollCycleType: choice.payrollCycleType };
  if (choice.cycleUpdatedAt) {
    next.cycleUpdatedAt = choice.cycleUpdatedAt;
  }
  return next;
}
var rawSeasonalWorkers = [
  {
    id: "1",
    code: "PNC-TV01",
    fullName: "Nguy\u1EC5n V\u0103n H\xF9ng",
    trade: "Th\u1EE3 h\xE0n \xE1p l\u1EF1c & k\u1EBFt c\u1EA5u 6G",
    skillLevel: "Th\u1EE3 b\u1EADc 5/7 (Ch\u1EE9ng ch\u1EC9 6G)",
    project: "D\u1EF1 \xE1n Vinhomes Grand Park",
    teamName: "\u0110\u1ED9i C\u01A1 \u0111i\u1EC7n & H\xE0n \xE1p l\u1EF1c",
    teamLeader: "KS. Tr\u1EA7n V\u0103n Minh",
    phone: "0903 112 345",
    idCard: "079085012345",
    bankAccount: "1903678901234",
    bankName: "Techcombank",
    paymentMethod: "BANK",
    joinDate: "02/08/2026",
    dailyRate: 65e4,
    actualWorkDays: 25,
    salaryByDays: 0,
    overtimeHours: 16,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 5e5,
    otherBonus: 5e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    // Đã có Cam kết 08/CK-TNCN
    personalIncomeTax: 0,
    advancePayment: 3e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "Th\u1EE3 h\xE0n ch\xEDnh ph\u1EE5 tr\xE1ch \u0111\u01B0\u1EDDng \u1ED1ng \xE1p l\u1EF1c Chiller t\u1EA7ng h\u1EA7m"
  },
  {
    id: "2",
    code: "PNC-TV02",
    fullName: "L\xEA Ho\xE0ng Nam",
    trade: "Th\u1EE3 \u0111i\u1EC7n ch\xEDnh M&E",
    skillLevel: "Th\u1EE3 b\u1EADc 4/7",
    project: "D\u1EF1 \xE1n Nh\xE0 m\xE1y D\u01B0\u1EE3c Mekophar",
    teamName: "\u0110\u1ED9i Thi c\xF4ng C\u01A1 \u0111i\u1EC7n 1",
    teamLeader: "KS. Phan Qu\u1ED1c To\xE0n",
    phone: "0918 223 456",
    idCard: "079086023456",
    bankAccount: "102938475610",
    bankName: "Vietcombank",
    paymentMethod: "BANK",
    joinDate: "05/08/2026",
    dailyRate: 6e5,
    actualWorkDays: 26,
    salaryByDays: 0,
    overtimeHours: 20,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 4e5,
    otherBonus: 3e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 2e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "\u0110\u1EA5u n\u1ED1i t\u1EE7 \u0111i\u1EC7n t\u1ED5ng MSB v\xE0 h\u1EC7 th\u1ED1ng chi\u1EBFu s\xE1ng ph\xE2n x\u01B0\u1EDFng"
  },
  {
    id: "3",
    code: "PNC-TV03",
    fullName: "Tr\u1EA7n \u0110\xECnh Tr\u1ECDng",
    trade: "Th\u1EE3 c\u01A1 \u0111i\u1EC7n l\u1EA1nh HVAC",
    skillLevel: "Th\u1EE3 ch\xEDnh",
    project: "D\u1EF1 \xE1n T\xF2a nh\xE0 Bitexco Nam S\xE0i G\xF2n",
    teamName: "\u0110\u1ED9i \u1ED0ng gi\xF3 & L\u1EA1nh",
    teamLeader: "KS. Nguy\u1EC5n V\u0103n B\u1EA3o",
    phone: "0937 334 567",
    idCard: "079087034567",
    bankAccount: "068192837465",
    bankName: "MB Bank",
    paymentMethod: "BANK",
    joinDate: "10/08/2026",
    dailyRate: 58e4,
    actualWorkDays: 24,
    salaryByDays: 0,
    overtimeHours: 12,
    overtimePay: 0,
    mealAllowance: 72e4,
    travelSafetyAllowance: 35e4,
    otherBonus: 0,
    totalIncome: 0,
    hasTaxCommitment: false,
    // Chưa nộp Cam kết 08 -> Khấu trừ 10%
    personalIncomeTax: 0,
    advancePayment: 2e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "Gia c\xF4ng \u1ED1ng gi\xF3 t\xF4n m\u1EA1 k\u1EBDm v\xE0 treo ty ren tr\u1EE5c k\u1EF9 thu\u1EADt"
  },
  {
    id: "4",
    code: "PNC-TV04",
    fullName: "V\u0169 V\u0103n Th\u1EAFng",
    trade: "Th\u1EE3 k\xE9o c\xE1p \u0111i\u1EC7n h\u1EA1 th\u1EBF & c\xE1p ng\u1EA7m",
    skillLevel: "Th\u1EE3 l\xE0nh ngh\u1EC1",
    project: "D\u1EF1 \xE1n Vinhomes Grand Park",
    teamName: "\u0110\u1ED9i Thi c\xF4ng C\u01A1 \u0111i\u1EC7n 1",
    teamLeader: "KS. Tr\u1EA7n V\u0103n Minh",
    phone: "0978 445 678",
    idCard: "079088045678",
    bankAccount: "246813579",
    bankName: "ACB",
    paymentMethod: "BANK",
    joinDate: "01/08/2026",
    dailyRate: 55e4,
    actualWorkDays: 25.5,
    salaryByDays: 0,
    overtimeHours: 24,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 3e5,
    otherBonus: 2e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 15e5,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "K\xE9o c\xE1p ng\u1EA7m XLPE t\u1EEB tr\u1EA1m bi\u1EBFn \xE1p v\xE0o ph\xF2ng \u0111i\u1EC7n ch\xEDnh"
  },
  {
    id: "5",
    code: "PNC-TV05",
    fullName: "Ph\u1EA1m Qu\u1ED1c B\u1EA3o",
    trade: "Th\u1EE3 thi c\xF4ng PCCC & B\xE1o ch\xE1y",
    skillLevel: "Th\u1EE3 b\u1EADc 3/7",
    project: "D\u1EF1 \xE1n Kho L\u1EA1nh KCN Long H\u1EADu",
    teamName: "\u0110\u1ED9i PCCC Ph\xFAc Nguy\xEAn",
    teamLeader: "KS. L\xEA V\u0103n H\u1EA3i",
    phone: "0945 556 789",
    idCard: "079089056789",
    bankAccount: "108876543210",
    bankName: "VietinBank",
    paymentMethod: "BANK",
    joinDate: "08/08/2026",
    dailyRate: 56e4,
    actualWorkDays: 26,
    salaryByDays: 0,
    overtimeHours: 18,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 4e5,
    otherBonus: 0,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 25e5,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "L\u1EAFp \u0111\u1EB7t \u0111\u01B0\u1EDDng \u1ED1ng ch\u1EEFa ch\xE1y v\xE1ch t\u01B0\u1EDDng v\xE0 \u0111\u1EA7u phun sprinkler"
  },
  {
    id: "6",
    code: "PNC-TV06",
    fullName: "B\xF9i V\u0103n \u0110\u1EA1t",
    trade: "Th\u1EE3 c\u01A1 kh\xED l\u1EAFp d\u1EF1ng & k\u1EBFt c\u1EA5u th\xE9p",
    skillLevel: "Th\u1EE3 ch\xEDnh",
    project: "D\u1EF1 \xE1n Nh\xE0 m\xE1y D\u01B0\u1EE3c Mekophar",
    teamName: "\u0110\u1ED9i C\u01A1 \u0111i\u1EC7n & H\xE0n \xE1p l\u1EF1c",
    teamLeader: "KS. Phan Qu\u1ED1c To\xE0n",
    phone: "0912 667 890",
    idCard: "079090067890",
    bankAccount: "0123456789",
    bankName: "Agribank",
    paymentMethod: "CASH",
    // Nhận tiền mặt tại công trường
    joinDate: "12/08/2026",
    dailyRate: 52e4,
    actualWorkDays: 23,
    salaryByDays: 0,
    overtimeHours: 10,
    overtimePay: 0,
    mealAllowance: 69e4,
    travelSafetyAllowance: 3e5,
    otherBonus: 0,
    totalIncome: 0,
    hasTaxCommitment: false,
    // Chưa nộp Cam kết 08 -> Khấu trừ 10%
    personalIncomeTax: 0,
    advancePayment: 1e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "L\u1EAFp d\u1EF1ng gi\xE0n \u0111\u1EE1 \u1ED1ng c\xF4ng ngh\u1EC7 t\u1EA7ng m\xE1i"
  },
  {
    id: "7",
    code: "PNC-TV07",
    fullName: "\u0110\u1EB7ng H\u1EEFu T\xE0i",
    trade: "KTV b\u1EA3o tr\xEC h\u1EC7 th\u1ED1ng Chiller & B\u01A1m",
    skillLevel: "K\u1EF9 thu\u1EADt vi\xEAn b\u1EADc 4/7",
    project: "D\u1EF1 \xE1n T\xF2a nh\xE0 Saigon Marina Q1",
    teamName: "\u0110\u1ED9i C\u01A1 \u0111i\u1EC7n l\u1EA1nh",
    teamLeader: "KS. Nguy\u1EC5n V\u0103n B\u1EA3o",
    phone: "0908 778 901",
    idCard: "079091078901",
    bankAccount: "12410002938475",
    bankName: "BIDV",
    paymentMethod: "BANK",
    joinDate: "01/08/2026",
    dailyRate: 62e4,
    actualWorkDays: 25,
    salaryByDays: 0,
    overtimeHours: 8,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 5e5,
    otherBonus: 4e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 3e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "C\xE2n ch\u1EC9nh \u0111\u1ED9ng c\u01A1 b\u01A1m gi\u1EA3i nhi\u1EC7t v\xE0 ch\u1EA1y th\u1EED nghi\u1EC7m h\u1EC7 th\u1ED1ng Chiller"
  },
  {
    id: "8",
    code: "PNC-TV08",
    fullName: "Ho\xE0ng V\u0103n Ph\xFAc",
    trade: "Th\u1EE3 ph\u1EE5 c\u01A1 \u0111i\u1EC7n c\xF4ng tr\xECnh",
    skillLevel: "Th\u1EE3 ph\u1EE5",
    project: "D\u1EF1 \xE1n Vinhomes Grand Park",
    teamName: "\u0110\u1ED9i Thi c\xF4ng C\u01A1 \u0111i\u1EC7n 2",
    teamLeader: "KS. Tr\u1EA7n V\u0103n Minh",
    phone: "0933 889 012",
    idCard: "079092089012",
    bankAccount: "9988776655",
    bankName: "Techcombank",
    paymentMethod: "CASH",
    // Nhận tiền mặt
    joinDate: "03/08/2026",
    dailyRate: 4e5,
    actualWorkDays: 26,
    salaryByDays: 0,
    overtimeHours: 14,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 2e5,
    otherBonus: 1e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 1e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "Ph\u1EE5 k\xE9o d\xE2y, lu\u1ED3n \u1ED1ng ghen v\xE0 h\u1ED7 tr\u1EE3 d\u1ECDn d\u1EB9p hi\u1EC7n tr\u01B0\u1EDDng thi c\xF4ng"
  },
  {
    id: "9",
    code: "PNC-TV09",
    fullName: "V\xF5 Minh Sang",
    trade: "Th\u1EE3 \u0111i\u1EC7n n\u01B0\u1EDBc M&E \xE2m t\u01B0\u1EDDng",
    skillLevel: "Th\u1EE3 l\xE0nh ngh\u1EC1",
    project: "D\u1EF1 \xE1n C\u0103n h\u1ED9 Sun Avenue Q2",
    teamName: "\u0110\u1ED9i Ho\xE0n thi\u1EC7n M&E",
    teamLeader: "KS. \u0110\u1ED7 Quang H\u01B0ng",
    phone: "0989 990 123",
    idCard: "079093090123",
    bankAccount: "5566778899",
    bankName: "Agribank",
    paymentMethod: "BANK",
    joinDate: "06/08/2026",
    dailyRate: 53e4,
    actualWorkDays: 24.5,
    salaryByDays: 0,
    overtimeHours: 16,
    overtimePay: 0,
    mealAllowance: 75e4,
    travelSafetyAllowance: 3e5,
    otherBonus: 2e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 2e6,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "C\u1EAFt \u0111\u1EE5c b\xEA t\xF4ng, \u0111i \u1ED1ng uPVC v\xE0 \u1ED1ng n\u01B0\u1EDBc n\xF3ng PPR c\u0103n h\u1ED9 m\u1EABu"
  },
  {
    id: "10",
    code: "PNC-TV10",
    fullName: "Phan Thanh B\xECnh",
    trade: "Th\u1EE3 c\u01A1 kh\xED \u0111\u1ED9t d\u1EADp m\xE1ng c\xE1p trunking",
    skillLevel: "Th\u1EE3 b\u1EADc 3/7",
    project: "X\u01B0\u1EDFng C\u01A1 \u0111i\u1EC7n Linh Xu\xE2n",
    teamName: "\u0110\u1ED9i Gia c\xF4ng C\u01A1 kh\xED x\u01B0\u1EDFng",
    teamLeader: "KS. L\xEA V\u0103n H\u1EA3i",
    phone: "0972 101 234",
    idCard: "079094001234",
    bankAccount: "1987654321",
    bankName: "VPBank",
    paymentMethod: "BANK",
    joinDate: "01/08/2026",
    dailyRate: 5e5,
    actualWorkDays: 26,
    salaryByDays: 0,
    overtimeHours: 22,
    overtimePay: 0,
    mealAllowance: 78e4,
    travelSafetyAllowance: 35e4,
    otherBonus: 3e5,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 15e5,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "V\u1EADn h\xE0nh m\xE1y ch\u1EA5n \u0111\u1ED9t m\xE1ng c\xE1p trunking v\xE0 thang m\xE1ng c\xE1p m\u1EA1 k\u1EBDm"
  },
  {
    id: "11",
    code: "PNC-TV11",
    fullName: "\u0110inh V\u0103n H\u1EADu",
    trade: "Th\u1EE3 h\xE0n \u0111i\u1EC7n & k\u1EBFt c\u1EA5u th\xE9p",
    skillLevel: "Th\u1EE3 ch\xEDnh",
    project: "X\u01B0\u1EDFng C\u01A1 \u0111i\u1EC7n Linh Xu\xE2n",
    teamName: "\u0110\u1ED9i C\u01A1 kh\xED x\u01B0\u1EDFng",
    teamLeader: "KS. L\xEA V\u0103n H\u1EA3i",
    phone: "0902 212 345",
    idCard: "079095012345",
    bankAccount: "0123987456",
    bankName: "Sacombank",
    paymentMethod: "CASH",
    // Nhận tiền mặt
    joinDate: "04/08/2026",
    dailyRate: 52e4,
    actualWorkDays: 25,
    salaryByDays: 0,
    overtimeHours: 12,
    overtimePay: 0,
    mealAllowance: 75e4,
    travelSafetyAllowance: 35e4,
    otherBonus: 0,
    totalIncome: 0,
    hasTaxCommitment: false,
    // Chưa nộp Cam kết 08 -> Khấu trừ 10%
    personalIncomeTax: 0,
    advancePayment: 15e5,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "H\xE0n khung gi\xE1 \u0111\u1EE1 \u1ED1ng th\xE9p PCCC v\xE0 thang m\xE1ng c\xE1p theo b\u1EA3n v\u1EBD x\u01B0\u1EDFng"
  },
  {
    id: "12",
    code: "PNC-TV12",
    fullName: "Tr\u1ECBnh \u0110\xECnh Khang",
    trade: "Th\u1EE3 ph\u1EE5 k\xE9o c\xE1p & lu\u1ED3n d\xE2y",
    skillLevel: "Th\u1EE3 ph\u1EE5",
    project: "D\u1EF1 \xE1n Kho L\u1EA1nh KCN Long H\u1EADu",
    teamName: "\u0110\u1ED9i Thi c\xF4ng C\u01A1 \u0111i\u1EC7n 2",
    teamLeader: "KS. Phan Qu\u1ED1c To\xE0n",
    phone: "0919 323 456",
    idCard: "079096023456",
    bankAccount: "1122334455",
    bankName: "MB Bank",
    paymentMethod: "CASH",
    // Nhận tiền mặt
    joinDate: "15/08/2026",
    dailyRate: 38e4,
    actualWorkDays: 22,
    salaryByDays: 0,
    overtimeHours: 8,
    overtimePay: 0,
    mealAllowance: 66e4,
    travelSafetyAllowance: 2e5,
    otherBonus: 0,
    totalIncome: 0,
    hasTaxCommitment: true,
    personalIncomeTax: 0,
    advancePayment: 8e5,
    totalDeductions: 0,
    netSalary: 0,
    status: "ACTIVE",
    notes: "Ph\u1EE5 k\xE9o c\xE1p \u0111i\u1EC1u khi\u1EC3n ph\xF2ng m\xE1y n\xE9n l\u1EA1nh v\xE0 h\u1ED7 tr\u1EE3 \u0111\u1ED9i th\u1EE3 ch\xEDnh"
  }
];
var initialSeasonalWorkers = rawSeasonalWorkers.map((rawW) => {
  const m10Period = getMonthlyPeriodForMonth(2026, 10)[0];
  const emptySheet = createEmptyTimesheetForPeriod(m10Period);
  const zeroCalc = recomputeSeasonalWorkerPayroll({
    ...rawW,
    actualWorkDays: 0,
    overtimeHours: 0,
    mealAllowance: 0,
    travelSafetyAllowance: 0,
    otherBonus: 0,
    advancePayment: 0,
    selectedForAttendance: false
  });
  return {
    ...zeroCalc,
    selectedForAttendance: false,
    payrollCycleType: "1_MONTH",
    currentPeriodKey: "2026-10_MONTH",
    currentWeekId: "M1",
    currentWeekLabel: m10Period.label,
    attendanceMonth: 10,
    attendanceYear: 2026,
    weeklyTimesheet: emptySheet,
    periodRecords: {},
    monthlyAttendance: {}
  };
});

// src/utils/payrollCalculator.ts
function calculateDaysSummary(daysMap) {
  let totalCong = 0;
  let totalVM = 0;
  let totalDM = 0;
  let totalNP = 0;
  let totalOT = 0;
  Object.values(daysMap || {}).forEach((d) => {
    if (!d) return;
    const rawStatus = d.statusType;
    const units = Number(d.workUnits || 0);
    const ot = Number(d.otHours || 0);
    const status2 = rawStatus === "ABSENT" && ot > 0 ? "OT_ONLY" : rawStatus;
    if (status2 === "LEAVE") {
      totalNP += 1;
    } else if (status2 === "ABSENT") {
      totalVM += 1;
    } else if (status2 === "LATE") {
      totalDM += 1;
      totalCong += units > 0 ? units : 1;
      totalOT += ot;
    } else if (status2 === "OT_ONLY") {
      totalOT += ot;
    } else {
      if (units > 0) {
        totalCong += units;
      }
      totalOT += ot;
    }
  });
  return {
    totalCong: Math.round(totalCong * 10) / 10,
    totalVM,
    totalDM,
    totalNP,
    totalOT: Math.round(totalOT * 10) / 10
  };
}
function synthesizeDaysMapFromTotals(month, year, actualWorkDays, overtimeHours, paidLeaveDays = 0, unpaidLeaveDays = 0) {
  if ((actualWorkDays || 0) <= 0 && (overtimeHours || 0) <= 0 && (paidLeaveDays || 0) <= 0 && (unpaidLeaveDays || 0) <= 0) {
    return {};
  }
  const totalDaysInMonth = new Date(year, month, 0).getDate();
  const mStr = String(month).padStart(2, "0");
  const generated = {};
  let remWork = Math.max(0, Number(actualWorkDays) || 0);
  let remLeave = Math.max(0, Math.round(Number(paidLeaveDays) || 0));
  let remAbsent = Math.max(0, Math.round(Number(unpaidLeaveDays) || 0));
  let remOt = Math.max(0, Math.round(Number(overtimeHours) || 0));
  for (let d = 1; d <= totalDaysInMonth; d++) {
    const dateObj = new Date(year, month - 1, d, 12, 0, 0);
    const isSunday = dateObj.getDay() === 0;
    const dateStr = `${String(d).padStart(2, "0")}/${mStr}/${year}`;
    if (isSunday) {
      if (remAbsent > 0) {
        generated[d] = {
          day: d,
          dateStr,
          workUnits: 0,
          statusType: "ABSENT",
          otHours: 0
        };
        remAbsent -= 1;
      }
      continue;
    }
    if (remWork >= 1) {
      generated[d] = {
        day: d,
        dateStr,
        workUnits: 1,
        statusType: "FULL",
        otHours: 0
      };
      remWork -= 1;
    } else if (remWork >= 0.5) {
      generated[d] = {
        day: d,
        dateStr,
        workUnits: 0.5,
        statusType: "HALF",
        otHours: 0
      };
      remWork = 0;
    } else if (remLeave > 0) {
      generated[d] = {
        day: d,
        dateStr,
        workUnits: 0,
        statusType: "LEAVE",
        otHours: 0
      };
      remLeave -= 1;
    } else if (remAbsent > 0) {
      generated[d] = {
        day: d,
        dateStr,
        workUnits: 0,
        statusType: "ABSENT",
        otHours: 0
      };
      remAbsent -= 1;
    }
  }
  if (remWork > 0) {
    for (let d = 1; d <= totalDaysInMonth; d++) {
      if (remWork <= 0) break;
      const dateStr = `${String(d).padStart(2, "0")}/${mStr}/${year}`;
      if (!generated[d] || generated[d].workUnits === 0) {
        const addUnit = remWork >= 1 ? 1 : 0.5;
        generated[d] = {
          day: d,
          dateStr,
          workUnits: addUnit,
          statusType: addUnit === 1 ? "FULL" : "HALF",
          otHours: generated[d]?.otHours || 0
        };
        remWork -= addUnit;
      }
    }
  }
  const workingDayNums = Object.keys(generated).map(Number).filter((d) => (generated[d]?.workUnits || 0) > 0);
  if (remOt > 0 && workingDayNums.length === 0) {
    const dateStr = `01/${mStr}/${year}`;
    generated[1] = {
      day: 1,
      dateStr,
      workUnits: 1,
      statusType: "FULL",
      otHours: remOt
    };
  } else {
    let pass = 0;
    while (remOt > 0 && workingDayNums.length > 0 && pass < 12) {
      for (const dNum of workingDayNums) {
        if (remOt <= 0) break;
        const addOt = Math.min(remOt, pass === 0 ? 3 : 1);
        generated[dNum] = {
          ...generated[dNum],
          otHours: (generated[dNum].otHours || 0) + addOt
        };
        remOt -= addOt;
      }
      pass++;
    }
  }
  return generated;
}
function buildMonthlyAttendanceRecord(month, year, actualWorkDays, overtimeHours, paidLeaveDays = 0, unpaidLeaveDays = 0, isManualUser = false) {
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const days = synthesizeDaysMapFromTotals(
    month,
    year,
    actualWorkDays,
    overtimeHours,
    paidLeaveDays,
    unpaidLeaveDays
  );
  if (isManualUser) {
    const stamp = (/* @__PURE__ */ new Date()).toISOString();
    Object.keys(days).forEach((k) => {
      const dNum = Number(k);
      if (days[dNum]) {
        days[dNum] = { ...days[dNum], updatedAt: stamp };
      }
    });
  }
  const summary = calculateDaysSummary(days);
  return {
    monthKey,
    month,
    year,
    totalWorkDays: summary.totalCong,
    totalOtHours: summary.totalOT,
    days,
    lastSubmittedAt: isManualUser ? (/* @__PURE__ */ new Date()).toISOString() : "2026-09-01T00:00:00.000Z",
    submittedBy: isManualUser ? "MANUAL_USER" : "ADMIN"
  };
}
function isGenuineUserEmployeeAttendance(rec) {
  if (!rec) return false;
  if (rec.submittedBy === "MANUAL_USER" || rec.submittedBy === "WORKER") {
    return true;
  }
  if (rec.days && typeof rec.days === "object") {
    const hasDayTimestamp = Object.values(rec.days).some((d) => Boolean(d && d.updatedAt));
    if (hasDayTimestamp) {
      return true;
    }
  }
  return false;
}
function normalizeEmpName(name) {
  if (!name) return "";
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toUpperCase().replace(/\s+/g, " ").trim();
}
var HISTORICAL_MONTH_10_BY_NAME = {
  "NGUYEN THANH THUY": { work: 27, ot: 0, np: 0, vm: 0 },
  "TRAN ANH MINH": { work: 27, ot: 0, np: 0, vm: 0 },
  "HAN VAN QUANG": { work: 27, ot: 90, np: 0, vm: 3 },
  "HAN KIEU DUY PHON": { work: 26, ot: 38, np: 0, vm: 2 },
  "LE DINH NGOC": { work: 26, ot: 100, np: 0, vm: 3 },
  "TRAN NGOC HOANG HUY": { work: 24.5, ot: 71, np: 0, vm: 3 },
  "DANG TAN PHIEU": { work: 24, ot: 73, np: 0, vm: 3 },
  "NGUYEN TAN VIET": { work: 27, ot: 98, np: 0, vm: 0 },
  "PHAM VAN KHOA": { work: 25.5, ot: 59.5, np: 0, vm: 0 }
};
var UNCLOCKED_OCT_2026_NAMES = /* @__PURE__ */ new Set([
  "ADMIN",
  "TRAN TAN DAT",
  "HO PHAN THANH LONG"
]);
function isLegacy19MockEmployeeList(list) {
  if (!Array.isArray(list) || list.length === 0) return false;
  if (list.length >= 14) return true;
  return list.some((e) => {
    if (!e) return false;
    const code = String(e.code || "").trim();
    const norm = normalizeEmpName(e.fullName);
    if (["PNC0004", "PNC0008", "PNC0014", "PNC0015", "PNC0016", "PNC0017", "PNC0018", "PNC0019"].includes(code)) {
      return true;
    }
    if (norm === "ADMIN") return true;
    if (code === "PNC0003" && norm === "TRAN ANH MINH") return true;
    if (code === "PNC0002" && norm === "NGUYEN THANH THUY") return true;
    return false;
  });
}
function sanitizeEmployeeMonthlyAttendance(emp) {
  const normName = normalizeEmpName(emp.fullName);
  const existingMonthly = {
    ...emp.monthlyAttendance || {}
  };
  const rec09 = existingMonthly["2026-09"];
  if (rec09 && !isGenuineUserEmployeeAttendance(rec09)) {
    const w09 = Number(rec09.totalWorkDays || 0);
    const ot09 = Number(rec09.totalOtHours || 0);
    const hasDays09 = rec09.days && Object.keys(rec09.days).length > 0;
    if (w09 > 0 || ot09 > 0 || hasDays09) {
      existingMonthly["2026-09"] = {
        monthKey: "2026-09",
        month: 9,
        year: 2026,
        totalWorkDays: 0,
        totalOtHours: 0,
        days: {},
        lastSubmittedAt: "2026-09-01T00:00:00.000Z",
        submittedBy: "ADMIN"
      };
    }
  }
  const rec11 = existingMonthly["2026-11"];
  if (rec11 && !isGenuineUserEmployeeAttendance(rec11)) {
    const rec102 = existingMonthly["2026-10"];
    const h10 = HISTORICAL_MONTH_10_BY_NAME[normName];
    const w11 = Number(rec11.totalWorkDays || 0);
    const ot11 = Number(rec11.totalOtHours || 0);
    const isDefault11 = rec11.lastSubmittedAt === "2026-09-01T00:00:00.000Z";
    const matchesOct = rec102 && w11 > 0 && w11 === Number(rec102.totalWorkDays || 0) && ot11 === Number(rec102.totalOtHours || 0) || h10 && w11 > 0 && w11 === h10.work && ot11 === h10.ot;
    if (isDefault11 || matchesOct || w11 >= 20) {
      existingMonthly["2026-11"] = {
        monthKey: "2026-11",
        month: 11,
        year: 2026,
        totalWorkDays: 0,
        totalOtHours: 0,
        days: {},
        lastSubmittedAt: "2026-09-01T00:00:00.000Z",
        submittedBy: "ADMIN"
      };
    }
  }
  const rec10 = existingMonthly["2026-10"];
  if (rec10 && !isGenuineUserEmployeeAttendance(rec10)) {
    const w10 = Number(rec10.totalWorkDays || 0);
    const ot10 = Number(rec10.totalOtHours || 0);
    if (UNCLOCKED_OCT_2026_NAMES.has(normName) && (w10 > 0 || ot10 > 0)) {
      existingMonthly["2026-10"] = {
        monthKey: "2026-10",
        month: 10,
        year: 2026,
        totalWorkDays: 0,
        totalOtHours: 0,
        days: {},
        lastSubmittedAt: "2026-09-01T00:00:00.000Z",
        submittedBy: "ADMIN"
      };
    } else if (HISTORICAL_MONTH_10_BY_NAME[normName]) {
      const h10 = HISTORICAL_MONTH_10_BY_NAME[normName];
      if (w10 !== h10.work || ot10 !== h10.ot) {
        existingMonthly["2026-10"] = buildMonthlyAttendanceRecord(
          10,
          2026,
          h10.work,
          h10.ot,
          h10.np,
          h10.vm
        );
      }
    }
  }
  return {
    ...emp,
    monthlyAttendance: existingMonthly
  };
}
function ensureEmployeeHistoricalMonths(emp) {
  const sanitized = sanitizeEmployeeMonthlyAttendance(emp);
  const existingMonthly = { ...sanitized.monthlyAttendance || {} };
  const normName = normalizeEmpName(sanitized.fullName);
  if (!existingMonthly["2026-10"]) {
    const h10 = HISTORICAL_MONTH_10_BY_NAME[normName];
    if (h10 && (h10.work > 0 || h10.ot > 0)) {
      existingMonthly["2026-10"] = buildMonthlyAttendanceRecord(
        10,
        2026,
        h10.work,
        h10.ot,
        h10.np,
        h10.vm
      );
    }
  }
  return {
    ...sanitized,
    monthlyAttendance: existingMonthly
  };
}
function recomputeEmployeePayroll(emp) {
  const stdDays = emp.standardWorkDays || 26;
  const actDays = Math.max(0, Number(emp.actualWorkDays) || 0);
  const overtimeHours = Math.max(0, Number(emp.overtimeHours) || 0);
  const paidLeaveDays = Math.max(0, Number(emp.paidLeaveDays) || 0);
  const isDaily = emp.salaryType === "DAILY";
  const responsibilityAllowance = Number(emp.responsibilityAllowance) || 0;
  const projectAllowance = Number(emp.projectAllowance) || 0;
  const mealAllowance = Number(emp.mealAllowance) || 0;
  const phoneTravelAllowance = Number(emp.phoneTravelAllowance) || 0;
  const kpiBonus = Number(emp.kpiBonus) || 0;
  const otherIncome = Number(emp.otherIncome) || 0;
  const isActive = (emp.status || "ACTIVE") === "ACTIVE";
  const hasParticipatedInAttendance = actDays > 0 || overtimeHours > 0 || paidLeaveDays > 0;
  const selectedForAttendance = isActive && hasParticipatedInAttendance;
  if (!hasParticipatedInAttendance) {
    return {
      ...emp,
      actualWorkDays: 0,
      overtimeHours: 0,
      selectedForAttendance: false,
      responsibilityAllowance,
      projectAllowance,
      salaryByActualDays: 0,
      overtimePay: 0,
      totalIncome: 0,
      socialInsurance: 0,
      healthInsurance: 0,
      unemploymentInsurance: 0,
      totalInsurance: 0,
      unionFee: 0,
      taxExemptIncome: 0,
      taxableIncome: 0,
      personalIncomeTax: 0,
      totalDeductions: emp.advancePayment || 0,
      netSalary: 0
    };
  }
  const effectiveDailyRate = isDaily ? emp.dailyRate || emp.baseSalary : emp.baseSalary / stdDays;
  const salaryByActualDays = Math.round(
    isDaily ? (emp.dailyRate || emp.baseSalary) * actDays : emp.baseSalary / stdDays * actDays
  );
  const hourlyRate = effectiveDailyRate / 8;
  const overtimePay = Math.round(hourlyRate * 1.5 * overtimeHours);
  const totalIncome = salaryByActualDays + responsibilityAllowance + projectAllowance + mealAllowance + phoneTravelAllowance + kpiBonus + overtimePay + otherIncome;
  const insBase = emp.insuranceSalary || 0;
  const socialInsurance = Math.round(insBase * 0.08);
  const healthInsurance = Math.round(insBase * 0.015);
  const unemploymentInsurance = Math.round(insBase * 0.01);
  const totalInsurance = socialInsurance + healthInsurance + unemploymentInsurance;
  const unionFee = 0;
  const personalIncomeTax = 0;
  const calculatedTaxableIncome = 0;
  const taxExempt = 0;
  const totalDeductions = totalInsurance + (emp.advancePayment || 0);
  const netSalary = Math.max(0, totalIncome - totalDeductions);
  return {
    ...emp,
    actualWorkDays: actDays,
    overtimeHours,
    selectedForAttendance,
    responsibilityAllowance,
    projectAllowance,
    salaryByActualDays,
    overtimePay,
    totalIncome,
    socialInsurance,
    healthInsurance,
    unemploymentInsurance,
    totalInsurance,
    unionFee,
    taxExemptIncome: taxExempt,
    taxableIncome: calculatedTaxableIncome,
    personalIncomeTax,
    totalDeductions,
    netSalary
  };
}
function syncEmployeeForMonth(emp, month, year, standardWorkDays = 26) {
  const withHistory = ensureEmployeeHistoricalMonths(emp);
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const monthRecord = withHistory.monthlyAttendance?.[monthKey];
  if (monthRecord) {
    let daysMap = monthRecord.days || {};
    if (Object.keys(daysMap).length === 0 && ((monthRecord.totalWorkDays || 0) > 0 || (monthRecord.totalOtHours || 0) > 0)) {
      daysMap = synthesizeDaysMapFromTotals(
        month,
        year,
        monthRecord.totalWorkDays || 0,
        monthRecord.totalOtHours || 0,
        0,
        0
      );
    }
    const summary = calculateDaysSummary(daysMap);
    const baseSynced = recomputeEmployeePayroll({
      ...withHistory,
      standardWorkDays: withHistory.standardWorkDays || standardWorkDays,
      actualWorkDays: summary.totalCong,
      overtimeHours: summary.totalOT,
      paidLeaveDays: summary.totalNP,
      unpaidLeaveDays: summary.totalVM,
      selectedForAttendance: summary.totalCong > 0 || summary.totalOT > 0 || summary.totalNP > 0,
      monthlyAttendance: {
        ...withHistory.monthlyAttendance || {},
        [monthKey]: {
          ...monthRecord,
          totalWorkDays: summary.totalCong,
          totalOtHours: summary.totalOT,
          days: daysMap
        }
      }
    });
    return baseSynced;
  }
  return recomputeEmployeePayroll({
    ...withHistory,
    standardWorkDays: withHistory.standardWorkDays || standardWorkDays,
    actualWorkDays: 0,
    overtimeHours: 0,
    paidLeaveDays: 0,
    unpaidLeaveDays: 0,
    selectedForAttendance: false
  });
}

// src/services/supabaseService.ts
var env = define_import_meta_env_default || {};
var isValidDailyAttendanceMap = (obj) => {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  if (keys.length === 0) return false;
  return keys.some((k) => {
    const n = Number(k);
    if (!Number.isInteger(n) || n < 1 || n > 31) return false;
    const val = obj[k];
    return val && typeof val === "object" && ("workUnits" in val || "otHours" in val || "statusType" in val || "day" in val);
  });
};
var isLeakedNov2026Record = (novRec, _octRec) => {
  if (!novRec) return false;
  if (isPhantomAutoSeasonalRecord(novRec)) {
    return true;
  }
  return false;
};
var materializeSeasonalMonthlyAttendance = (worker, _periodCode) => {
  const sanitized = sanitizeSeasonalWorkerAttendance(worker);
  const nextMonthly = { ...sanitized.monthlyAttendance || {} };
  const nextPeriodRecords = { ...sanitized.periodRecords || {} };
  if (sanitized.payrollCycleType !== "TEAM") {
    Object.entries(nextMonthly).forEach(([mKey, mRec]) => {
      if (!mRec) return;
      if (!isValidDailyAttendanceMap(mRec.days)) {
        nextMonthly[mKey] = {
          ...mRec,
          totalWorkDays: 0,
          totalOtHours: 0,
          days: {}
        };
      }
    });
  }
  return {
    ...sanitized,
    monthlyAttendance: nextMonthly,
    periodRecords: nextPeriodRecords
  };
};
var fetchAllRowsPaginated = async (client, table, selectCols, applyFilter) => {
  const PAGE_SIZE = 1e3;
  const allRows = [];
  let from = 0;
  for (let page = 0; page < 50; page++) {
    let query = client.from(table).select(selectCols).range(from, from + PAGE_SIZE - 1);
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
var incrementalCacheByClient = /* @__PURE__ */ new WeakMap();
var incrementalUnsupportedUntil = /* @__PURE__ */ new Map();
var INCREMENTAL_RETRY_MS = 10 * 60 * 1e3;
var INCREMENTAL_FULL_RELOAD_RATIO = 0.4;
var incrementalLoadStats = { full: 0, incremental: 0, changedRows: 0 };
var cloneRows = (rows) => typeof structuredClone === "function" ? structuredClone(rows) : JSON.parse(JSON.stringify(rows));
var fetchAllRowsStrict = async (client, table, selectCols, applyFilter) => {
  const PAGE_SIZE = 1e3;
  const allRows = [];
  for (let page = 0; page < 200; page++) {
    const from = page * PAGE_SIZE;
    let query = client.from(table).select(selectCols).order("id", { ascending: true }).range(from, from + PAGE_SIZE - 1);
    if (applyFilter) query = applyFilter(query);
    const { data, error } = await query;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error(`Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c b\u1EA3ng ${table}`);
    allRows.push(...data);
    if (data.length < PAGE_SIZE) return allRows;
  }
  throw new Error(`B\u1EA3ng ${table} qu\xE1 l\u1EDBn \u0111\u1EC3 t\u1EA3i theo d\xF2ng`);
};
var fetchTableRowsIncremental = async (client, table) => {
  let byTable = incrementalCacheByClient.get(client);
  if (!byTable) {
    byTable = /* @__PURE__ */ new Map();
    incrementalCacheByClient.set(client, byTable);
  }
  const unsupportedUntil = incrementalUnsupportedUntil.get(table) || 0;
  const fullLoad = async () => {
    incrementalLoadStats.full++;
    const rows = await fetchAllRowsPaginated(client, table, "*");
    const hasStamps = rows.length > 0 && rows.every((r) => r && r.id != null && r.pncons_touched_at);
    if (hasStamps) {
      const cache2 = { rows: /* @__PURE__ */ new Map(), stamps: /* @__PURE__ */ new Map() };
      rows.forEach((r) => {
        cache2.rows.set(String(r.id), r);
        cache2.stamps.set(String(r.id), String(r.pncons_touched_at));
      });
      byTable.set(table, cache2);
    } else {
      byTable.delete(table);
    }
    return cloneRows(rows);
  };
  if (Date.now() < unsupportedUntil) return fullLoad();
  const cache = byTable.get(table);
  if (!cache) return fullLoad();
  let light;
  try {
    light = await fetchAllRowsStrict(client, table, "id, pncons_touched_at");
  } catch {
    incrementalUnsupportedUntil.set(table, Date.now() + INCREMENTAL_RETRY_MS);
    byTable.delete(table);
    return fullLoad();
  }
  const liveIds = /* @__PURE__ */ new Set();
  const changedIds = [];
  for (const r of light) {
    const id = String(r?.id ?? "");
    if (!id || !r.pncons_touched_at) return fullLoad();
    liveIds.add(id);
    if (!cache.rows.has(id) || cache.stamps.get(id) !== String(r.pncons_touched_at)) changedIds.push(id);
  }
  if (light.length > 0 && changedIds.length > light.length * INCREMENTAL_FULL_RELOAD_RATIO) return fullLoad();
  let changedRows = [];
  if (changedIds.length > 0) {
    try {
      changedRows = [];
      for (let i = 0; i < changedIds.length; i += 100) {
        const chunk = changedIds.slice(i, i + 100);
        changedRows.push(...await fetchAllRowsStrict(client, table, "*", (q) => q.in("id", chunk)));
      }
    } catch {
      byTable.delete(table);
      return fullLoad();
    }
  }
  Array.from(cache.rows.keys()).forEach((id) => {
    if (!liveIds.has(id)) {
      cache.rows.delete(id);
      cache.stamps.delete(id);
    }
  });
  const fetchedIds = /* @__PURE__ */ new Set();
  changedRows.forEach((r) => {
    const id = String(r.id);
    fetchedIds.add(id);
    cache.rows.set(id, r);
    cache.stamps.set(id, String(r.pncons_touched_at || ""));
  });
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
var parsePeriodCodeToMonthKey = (periodCode) => {
  const m = String(periodCode || "").trim().match(/^(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const monthNum = Number(m[1]);
  const yearNum = Number(m[2]);
  if (monthNum < 1 || monthNum > 12 || yearNum < 2e3) return null;
  return `${yearNum}-${String(monthNum).padStart(2, "0")}`;
};
var getCurrentPeriodCodeFallback = () => {
  const now = /* @__PURE__ */ new Date();
  return `${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;
};
var extractMonthYearFromKeyOrRec = (mKey, mRec) => {
  let month = Number(mRec?.month || 0);
  let year = Number(mRec?.year || 0);
  if (!(month >= 1 && month <= 12 && year >= 2e3)) {
    const match = String(mKey || mRec?.monthKey || "").match(/^(\d{4})-(\d{1,2})$/);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
    }
  }
  if (month >= 1 && month <= 12 && year >= 2e3) {
    return { month, year };
  }
  return null;
};
var stripInternalAttendanceFlags = (rec) => {
  if (!rec || typeof rec !== "object") return rec;
  const clean = { ...rec };
  delete clean.__deletedDays;
  delete clean.__explicitClearMonth;
  delete clean.__singleDayUpdate;
  return clean;
};
var recomputeMonthlyTotalsFromDaysMap = (daysMap) => {
  const normalized = {};
  let sumWork = 0;
  let sumOt = 0;
  Object.entries(daysMap || {}).forEach(([k, val]) => {
    const dNum = Number(k);
    if (!Number.isInteger(dNum) || dNum < 1 || dNum > 31 || !val || typeof val !== "object") return;
    const prev = normalized[dNum];
    if (prev) {
      const prevTs = prev.updatedAt ? new Date(prev.updatedAt).getTime() : 0;
      const curTs = val.updatedAt ? new Date(val.updatedAt).getTime() : 0;
      if (prevTs > curTs) return;
    }
    normalized[dNum] = { ...val, day: dNum };
  });
  Object.values(normalized).forEach((d) => {
    const rawSt = d.statusType;
    const u = Number(d.workUnits || 0);
    const ot = Number(d.otHours || 0);
    const st = rawSt === "ABSENT" && ot > 0 ? "OT_ONLY" : rawSt;
    if (st === "LATE") {
      sumWork += u > 0 ? u : 1;
      sumOt += ot;
    } else if (st === "OT_ONLY") {
      sumOt += ot;
    } else if (st !== "ABSENT" && st !== "LEAVE") {
      if (u > 0) sumWork += u;
      sumOt += ot;
    }
  });
  return {
    days: normalized,
    totalWorkDays: Math.round(sumWork * 10) / 10,
    totalOtHours: Math.round(sumOt * 10) / 10
  };
};
var mergeDailyAttendanceRecordsSafe = (cloudRec, rawLocalRec, options) => {
  const isTargetSaveMonth = Boolean(options?.isTargetSaveMonth);
  const preferLocalOnTie = options?.preferLocalOnTie ?? true;
  const explicitClear = Boolean(rawLocalRec?.__explicitClearMonth);
  const deletedDays = Array.isArray(rawLocalRec?.__deletedDays) ? rawLocalRec.__deletedDays.map((x) => Number(x)).filter((n) => Number.isInteger(n)) : [];
  const cleanLocal = stripInternalAttendanceFlags(rawLocalRec);
  const cleanCloud = stripInternalAttendanceFlags(cloudRec);
  const cloudTs = cleanCloud?.lastSubmittedAt ? new Date(cleanCloud.lastSubmittedAt).getTime() : 0;
  const localTs = cleanLocal?.lastSubmittedAt ? new Date(cleanLocal.lastSubmittedAt).getTime() : 0;
  const guaranteedNewerIso = new Date(
    Math.max(Date.now(), cloudTs + 1e3, localTs)
  ).toISOString();
  if (!cleanCloud) {
    if (!cleanLocal) return { record: cleanLocal, didMerge: false };
    return {
      record: isTargetSaveMonth ? {
        ...cleanLocal,
        lastSubmittedAt: new Date(Math.max(Date.now(), localTs)).toISOString()
      } : cleanLocal,
      didMerge: false
    };
  }
  if (!cleanLocal) {
    return { record: cleanCloud, didMerge: false };
  }
  const cloudHasDays = isValidDailyAttendanceMap(cleanCloud.days);
  const localHasDays = isValidDailyAttendanceMap(cleanLocal.days);
  const cloudIsDefault = cleanCloud.lastSubmittedAt === "2026-09-01T00:00:00.000Z" || cleanCloud.lastSubmittedAt === "2026-10-01T00:00:00.000Z";
  const localIsDefault = cleanLocal.lastSubmittedAt === "2026-09-01T00:00:00.000Z" || cleanLocal.lastSubmittedAt === "2026-10-01T00:00:00.000Z";
  if (explicitClear) {
    return {
      record: {
        ...cleanLocal,
        days: {},
        totalWorkDays: 0,
        totalOtHours: 0,
        lastSubmittedAt: guaranteedNewerIso,
        submittedBy: cleanLocal.submittedBy || options?.defaultSubmittedBy || "MANUAL_USER"
      },
      didMerge: true
    };
  }
  if (!isTargetSaveMonth && localIsDefault && !cloudIsDefault && (cloudHasDays || Number(cleanCloud.totalWorkDays || 0) > 0)) {
    return { record: cleanCloud, didMerge: false };
  }
  if (!localHasDays && cloudHasDays && deletedDays.length === 0) {
    return { record: cleanCloud, didMerge: true };
  }
  if (!cloudHasDays) {
    const recomputed = localHasDays ? recomputeMonthlyTotalsFromDaysMap(cleanLocal.days) : { days: {}, totalWorkDays: Number(cleanLocal.totalWorkDays || 0), totalOtHours: Number(cleanLocal.totalOtHours || 0) };
    return {
      record: {
        ...cleanLocal,
        days: recomputed.days,
        totalWorkDays: recomputed.totalWorkDays,
        totalOtHours: recomputed.totalOtHours,
        lastSubmittedAt: isTargetSaveMonth ? guaranteedNewerIso : cleanLocal.lastSubmittedAt || guaranteedNewerIso
      },
      didMerge: false
    };
  }
  const mergedDaysRaw = {};
  const cloudNormalized = recomputeMonthlyTotalsFromDaysMap(cleanCloud.days).days;
  const localNormalized = localHasDays ? recomputeMonthlyTotalsFromDaysMap(cleanLocal.days).days : {};
  Object.entries(cloudNormalized).forEach(([dKey, cDay]) => {
    mergedDaysRaw[Number(dKey)] = cDay;
  });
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
    } else if (lDayTs > 0 && cDayTs === 0) {
      mergedDaysRaw[dNum] = lDay;
    } else if (cDayTs > 0 && lDayTs === 0) {
      if (isTargetSaveMonth && localMonthNewer) {
        mergedDaysRaw[dNum] = lDay;
      }
    } else {
      if (isTargetSaveMonth || localMonthNewer || !cloudMonthNewer && preferLocalOnTie) {
        mergedDaysRaw[dNum] = lDay;
      }
    }
  });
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
      submittedBy: cleanLocal.submittedBy || cleanCloud.submittedBy || options?.defaultSubmittedBy || "MANUAL_USER"
    },
    didMerge: true
  };
};
var upsertAttendanceRecordsSafe = async (client, rawPayloads) => {
  if (!Array.isArray(rawPayloads) || rawPayloads.length === 0) return true;
  const dedupedByKey = /* @__PURE__ */ new Map();
  const usedIds = /* @__PURE__ */ new Set();
  rawPayloads.forEach((item) => {
    if (!item || !item.worker_code || !item.month || !item.year) return;
    const key = `${String(item.worker_code).trim()}_${Number(item.year)}_${Number(item.month)}`;
    dedupedByKey.set(key, item);
  });
  const batch = [];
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
    const { error: firstErr } = await client.from("attendance_records").upsert(chunk, { onConflict: "id" });
    if (!firstErr) continue;
    try {
      const workerCodes = Array.from(
        new Set(chunk.map((b) => String(b.worker_code).trim()).filter(Boolean))
      );
      if (workerCodes.length > 0) {
        const { data: existingRows } = await client.from("attendance_records").select("id, worker_code, month, year").in("worker_code", workerCodes);
        if (Array.isArray(existingRows) && existingRows.length > 0) {
          const existingIdByKey = /* @__PURE__ */ new Map();
          const conflictIds = [];
          existingRows.forEach((r) => {
            const rKey = `${String(r.worker_code || "").trim()}_${Number(r.year)}_${Number(r.month)}`;
            if (!existingIdByKey.has(rKey) && r.id) {
              existingIdByKey.set(rKey, String(r.id));
            } else if (r.id) {
              conflictIds.push(String(r.id));
            }
          });
          const alignedChunk = chunk.map((b) => {
            const bKey = `${String(b.worker_code).trim()}_${Number(b.year)}_${Number(b.month)}`;
            const existingId = existingIdByKey.get(bKey);
            return existingId ? { ...b, id: existingId } : b;
          });
          if (conflictIds.length > 0) {
            try {
              await client.from("attendance_records").delete().in("id", conflictIds);
            } catch {
            }
          }
          const { error: secondErr } = await client.from("attendance_records").upsert(alignedChunk, { onConflict: "id" });
          if (!secondErr) continue;
        }
      }
      for (const row of chunk) {
        const { error: rowErr } = await client.from("attendance_records").upsert(row, { onConflict: "id" });
        if (!rowErr) continue;
        const { data: updData, error: updErr } = await client.from("attendance_records").update({
          worker_type: row.worker_type,
          worker_name: row.worker_name,
          project_code: row.project_code,
          period_key: row.period_key,
          total_work_days: row.total_work_days,
          total_ot_hours: row.total_ot_hours,
          attendance_data: row.attendance_data,
          updated_at: row.updated_at
        }).eq("worker_code", row.worker_code).eq("month", row.month).eq("year", row.year).select("id");
        if (!updErr && Array.isArray(updData) && updData.length > 0) {
          continue;
        }
        await client.from("attendance_records").delete().eq("worker_code", row.worker_code).eq("month", row.month).eq("year", row.year);
        const { error: insErr } = await client.from("attendance_records").insert(row);
        if (insErr) {
          allSucceeded = false;
          console.warn("[Supabase Sync] attendance_records row insert failed:", row.worker_code, row.month, row.year, insErr.message);
        }
      }
    } catch (fallbackErr) {
      allSucceeded = false;
      console.warn("[Supabase Sync] upsertAttendanceRecordsSafe fallback warning:", fallbackErr);
    }
  }
  return allSucceeded;
};
var memorySupabaseUrl = "";
var memorySupabaseAnonKey = "";
var getSupabaseConfig = () => {
  if (isWorkerLinkPage()) return { url: "", anonKey: "" };
  let savedUrl = "";
  let savedKey = "";
  try {
    savedUrl = localStorage.getItem("supabase_config_url") || "";
    savedKey = localStorage.getItem("supabase_config_anon_key") || "";
  } catch {
  }
  const envUrl = env.VITE_SUPABASE_URL || "";
  const envKey = env.VITE_SUPABASE_ANON_KEY || "";
  const rawUrl = (savedUrl || memorySupabaseUrl || envUrl).trim();
  const cleanUrl = rawUrl.replace(/\/+$/, "");
  const cleanKey = (savedKey || memorySupabaseAnonKey || envKey).trim();
  return {
    url: cleanUrl,
    anonKey: cleanKey
  };
};
var setSupabaseConfig = (url, anonKey) => {
  const cleanUrl = url.trim().replace(/^["']+|["']+$/g, "").replace(/\/+$/, "");
  const cleanKey = anonKey.trim().replace(/^["']+|["']+$/g, "");
  memorySupabaseUrl = cleanUrl;
  memorySupabaseAnonKey = cleanKey;
  try {
    localStorage.setItem("supabase_config_url", cleanUrl);
    localStorage.setItem("supabase_config_anon_key", cleanKey);
  } catch {
  }
  teardownSharedRealtimeChannel();
  cachedClient = null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("pncons-supabase-config-changed"));
    if (isBackendApiAvailable()) fetch("/api/supabase-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey })
    }).catch(() => {
    });
  }
};
var isSupabaseConfigured = () => {
  const { url, anonKey } = getSupabaseConfig();
  return Boolean(
    url && anonKey && !url.includes("your-project-id") && !anonKey.includes("...") && url.startsWith("https://")
  );
};
var cachedClient = null;
var PNCONS_CLIENT_VERSION = "20261213";
var SUPABASE_REQUEST_TIMEOUT_MS = 4e4;
var fetchWithTimeout = (input, init) => {
  const controller = new AbortController();
  const outerSignal = init?.signal;
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  const method = String(init?.method || "GET").toUpperCase();
  const limitMs = method === "GET" || method === "HEAD" ? 9e4 : SUPABASE_REQUEST_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), limitMs);
  return fetch(input, { ...init || {}, signal: controller.signal }).then((res) => {
    if (res.status === 401 || res.status === 403) noteAccessDenied();
    return res;
  }).catch((err) => {
    if (controller.signal.aborted && !outerSignal?.aborted) {
      throw new Error(`Supabase Cloud kh\xF4ng tr\u1EA3 l\u1EDDi sau ${limitMs / 1e3} gi\xE2y (m\u1EA1ng ch\u1EADm?)`);
    }
    throw err;
  }).finally(() => clearTimeout(timer));
};
var pnconsClientOptions = {
  auth: { persistSession: false },
  global: { headers: { "x-pncons-client": PNCONS_CLIENT_VERSION }, fetch: fetchWithTimeout }
};
var getSupabaseClient = (overrideUrl, overrideKey) => {
  if (overrideUrl && overrideKey) {
    const cleanUrl = overrideUrl.trim().replace(/\/+$/, "");
    const cleanKey = overrideKey.trim();
    if (cleanUrl.startsWith("https://") && cleanKey) {
      try {
        return createClient(cleanUrl, cleanKey, pnconsClientOptions);
      } catch (e) {
        console.error("Failed to create override Supabase client:", e);
        return null;
      }
    }
  }
  if (cachedClient) return cachedClient;
  const { url, anonKey } = getSupabaseConfig();
  if (url && anonKey && url.startsWith("https://")) {
    try {
      cachedClient = createClient(url, anonKey, {
        ...pnconsClientOptions,
        ...typeof window !== "undefined" ? { accessToken: async () => await getManagerToken() || anonKey } : {}
      });
      return cachedClient;
    } catch (e) {
      console.error("Failed to create Supabase client:", e);
      return null;
    }
  }
  return null;
};
var loadCompanyConfigFromSupabase = async () => {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client.from("company_config").select("*").eq("id", "default").single();
    if (error || !data) return null;
    return data.config_json || null;
  } catch {
    return null;
  }
};
var fetchRowsOfOnePerson = async (client, table, codeOrId) => {
  const byCode = await fetchAllRowsStrict(client, table, "*", (q) => q.eq("code", codeOrId));
  if (byCode.length > 0) return byCode;
  return fetchAllRowsStrict(client, table, "*", (q) => q.eq("id", codeOrId.replace(/^PERM_/, "")));
};
var loadRawAttendanceRowsFromSupabase = async () => {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    return await fetchTableRowsIncremental(client, "attendance_records");
  } catch {
    return [];
  }
};
var loadEmployeesFromSupabase = async (periodCode, prefetchedAttendance, onlyCode) => {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const [empRes, attRecords] = await Promise.all([
      (onlyCode ? fetchRowsOfOnePerson(client, "employees", onlyCode) : fetchTableRowsIncremental(client, "employees")).then(
        (rows) => ({ data: rows, error: null }),
        (error2) => ({ data: null, error: error2 })
      ),
      prefetchedAttendance !== void 0 ? Promise.resolve(prefetchedAttendance) : onlyCode ? fetchAllRowsStrict(client, "attendance_records", "*", (q) => q.eq("worker_code", onlyCode)) : loadRawAttendanceRowsFromSupabase()
    ]);
    const { data, error } = empRes;
    if (error || !data || data.length === 0) return null;
    const list = data.map((item) => {
      const emp = item.employee_data || {};
      const rowUpdatedTs = item.updated_at ? new Date(item.updated_at).getTime() : 0;
      return {
        ...emp,
        id: String(item.id || emp.id),
        code: String(item.code || emp.code),
        fullName: emp.fullName || item.name || "Nh\xE2n vi\xEAn",
        department: emp.department || item.department || "Ph\xF2ng ban",
        title: emp.title || item.title || item.position || "Nh\xE2n vi\xEAn",
        phone: emp.phone ?? item.phone ?? "",
        email: emp.email ?? item.email ?? "",
        taxCode: emp.taxCode ?? item.tax_code ?? "",
        idCard: emp.idCard ?? item.id_card ?? "",
        joinDate: emp.joinDate || item.join_date || "01/01/2026",
        status: emp.status || item.status || "ACTIVE",
        contractType: emp.contractType || item.contract_type || "H\u0110L\u0110 X\xE1c \u0111\u1ECBnh th\u1EDDi h\u1EA1n (24 th\xE1ng)",
        salaryType: emp.salaryType || item.salary_type || "MONTHLY",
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
        bankAccount: emp.bankAccount ?? item.bank_account ?? "",
        bankName: emp.bankName || item.bank_name || "Vietcombank",
        sortOrder: typeof emp.sortOrder === "number" ? emp.sortOrder : Number(item.sort_order || 99),
        updatedAt: Number(emp.updatedAt || rowUpdatedTs || 0)
      };
    }).filter((emp) => emp && emp.fullName);
    if (isLegacy19MockEmployeeList(list)) {
      return null;
    }
    if (attRecords.length > 0) {
      list.forEach((emp) => {
        const empNormName = normalizeEmpName(emp.fullName);
        const matchingAtts = attRecords.filter((a) => {
          if (a.worker_type && a.worker_type !== "PERMANENT") return false;
          const codeMatch = a.worker_code === emp.code || a.worker_code === emp.id;
          if (!codeMatch) return false;
          if (a.worker_name && normalizeEmpName(a.worker_name) !== empNormName) {
            return false;
          }
          return true;
        }).sort((a, b) => {
          const ta = a.updated_at ? new Date(a.updated_at).getTime() : 0;
          const tb = b.updated_at ? new Date(b.updated_at).getTime() : 0;
          return ta - tb;
        });
        matchingAtts.forEach((att) => {
          const mNum = Number(att.month);
          const yNum = Number(att.year);
          const mStr = String(mNum).padStart(2, "0");
          const monthKey = `${yNum}-${mStr}`;
          if (!emp.monthlyAttendance) emp.monthlyAttendance = {};
          const existingRec = emp.monthlyAttendance[monthKey];
          const existingTs = existingRec?.lastSubmittedAt ? new Date(existingRec.lastSubmittedAt).getTime() : 0;
          const existingHasDays = isValidDailyAttendanceMap(existingRec?.days);
          const empUpdatedTs = Number(emp.updatedAt || 0);
          const attTs = att.updated_at ? new Date(att.updated_at).getTime() : 0;
          const attHasDays = isValidDailyAttendanceMap(att.attendance_data);
          const attIsExplicitClear = !attHasDays && att.attendance_data && typeof att.attendance_data === "object" && Object.keys(att.attendance_data).length === 0 && Number(att.total_work_days || 0) === 0 && Number(att.total_ot_hours || 0) === 0 && attTs > Math.max(existingTs, empUpdatedTs) + 1500;
          if (attIsExplicitClear) {
            emp.monthlyAttendance[monthKey] = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: 0,
              totalOtHours: 0,
              days: {},
              lastSubmittedAt: att.updated_at,
              submittedBy: existingRec?.submittedBy === "MANUAL_USER" ? "MANUAL_USER" : "WORKER"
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
              submittedBy: existingRec?.submittedBy === "MANUAL_USER" ? "MANUAL_USER" : "WORKER"
            };
            if (!existingRec || !existingHasDays && Number(existingRec.totalWorkDays || 0) === 0) {
              emp.monthlyAttendance[monthKey] = attAsRec;
            } else if (existingHasDays) {
              emp.monthlyAttendance[monthKey] = mergeDailyAttendanceRecordsSafe(existingRec, attAsRec, {
                isTargetSaveMonth: false,
                preferLocalOnTie: attTs > existingTs
              }).record;
            }
          }
        });
      });
    }
    return list.map((emp) => sanitizeEmployeeMonthlyAttendance(emp)).sort((a, b) => {
      if (typeof a.sortOrder === "number" && typeof b.sortOrder === "number" && a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return (a.code || "").localeCompare(b.code || "", void 0, { numeric: true, sensitivity: "base" });
    });
  } catch {
    return null;
  }
};
var cleanedPhantomAttIds = /* @__PURE__ */ new Set();
var loadSeasonalWorkersFromSupabase = async (periodCode, prefetchedAttendance, onlyCode) => {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const [seaRes, rawAtts] = await Promise.all([
      (onlyCode ? fetchRowsOfOnePerson(client, "seasonal_workers", onlyCode) : fetchTableRowsIncremental(client, "seasonal_workers")).then(
        (rows) => ({ data: rows, error: null }),
        (error2) => ({ data: null, error: error2 })
      ),
      prefetchedAttendance !== void 0 ? Promise.resolve(prefetchedAttendance) : onlyCode ? fetchAllRowsStrict(client, "attendance_records", "*", (q) => q.eq("worker_code", onlyCode)) : loadRawAttendanceRowsFromSupabase()
    ]);
    const { data, error } = seaRes;
    if (error || !data || data.length === 0) return null;
    const attRecords = rawAtts.filter(
      (a) => !a.worker_type || a.worker_type === "SEASONAL"
    );
    const list = data.map((item) => {
      const { __isUrlFallback: _linkFlag, ...w } = item.worker_data || {};
      const canonicalId = item.id || w.id;
      const canonicalCode = item.code || w.code;
      const rowUpdatedTs = item.updated_at ? new Date(item.updated_at).getTime() : 0;
      return {
        ...w,
        id: String(canonicalId),
        code: String(canonicalCode),
        fullName: w.fullName || item.name || "C\xF4ng nh\xE2n",
        trade: w.trade || item.trade || "",
        skillLevel: w.skillLevel || item.skill_level || "Th\u1EE3 ch\xEDnh",
        project: w.project || item.project || "",
        teamName: w.teamName || item.team || item.team_name || "",
        bankAccount: w.bankAccount ?? item.bank_account ?? "",
        bankName: w.bankName || item.bank_name || ((w.paymentMethod || item.payment_method) === "CASH" ? "Ti\u1EC1n m\u1EB7t" : "Vietcombank"),
        paymentMethod: w.paymentMethod || item.payment_method || "BANK",
        payrollCycleType: w.payrollCycleType || item.payroll_cycle_type || "1_MONTH",
        status: w.status || item.status || "ACTIVE",
        phone: w.phone || item.phone || "",
        idCard: w.idCard || item.id_card || "",
        actualWorkDays: Number(w.actualWorkDays ?? item.actual_work_days ?? 0),
        overtimeHours: Number(w.overtimeHours ?? item.overtime_hours ?? 0),
        overtimePay: Number(w.overtimePay ?? item.overtime_pay ?? 0),
        dailyRate: (w.payrollCycleType || item.payroll_cycle_type) === "TEAM" ? 0 : Number(w.dailyRate ?? item.daily_rate ?? 0),
        salaryByDays: Number(
          w.salaryByDays ?? ((w.payrollCycleType || item.payroll_cycle_type) === "TEAM" ? w.dailyRate ?? item.daily_rate : 0) ?? 0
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
        sortOrder: typeof w.sortOrder === "number" ? w.sortOrder : item.sort_order,
        updatedAt: Math.max(Number(w.updatedAt || 0), rowUpdatedTs)
      };
    }).filter((w) => w && (w.fullName || w.code));
    if (attRecords.length > 0) {
      const leakedAttIdsToDelete = [];
      list.forEach((w) => {
        if (w.payrollCycleType === "TEAM") return;
        const workerCode = w.code || w.id;
        const matchingAtts = attRecords.filter(
          (a) => a.worker_code === workerCode || a.worker_code === w.code || a.worker_code === w.id
        ).sort((a, b) => {
          const ta = a.updated_at ? new Date(a.updated_at).getTime() : 0;
          const tb = b.updated_at ? new Date(b.updated_at).getTime() : 0;
          return ta - tb;
        });
        const octAtt = matchingAtts.find((a) => Number(a.month) === 10 && Number(a.year) === 2026);
        matchingAtts.forEach((att) => {
          const mNum = Number(att.month);
          const yNum = Number(att.year);
          const mStr = String(mNum).padStart(2, "0");
          const monthKey = `${yNum}-${mStr}`;
          if (!w.monthlyAttendance) w.monthlyAttendance = {};
          if (isPhantomAutoSeasonalRecord(att) || mNum === 11 && yNum === 2026 && isLeakedNov2026Record(att, w.monthlyAttendance["2026-10"] || octAtt)) {
            const attIdStr = att.id ? String(att.id) : "";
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
          const attIsExplicitClear = !attHasValidDays && att.attendance_data && typeof att.attendance_data === "object" && Object.keys(att.attendance_data).length === 0 && attWorkDays === 0 && attOtHours === 0 && attTs > Math.max(existingTs, workerUpdatedTs) + 1500;
          if (attIsExplicitClear) {
            w.monthlyAttendance[monthKey] = {
              monthKey,
              month: mNum,
              year: yNum,
              totalWorkDays: 0,
              totalOtHours: 0,
              days: {},
              lastSubmittedAt: att.updated_at,
              submittedBy: "WORKER"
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
              submittedBy: "WORKER"
            };
            if (!existingRec || !existingHasValidDays && Number(existingRec.totalWorkDays || 0) === 0) {
              w.monthlyAttendance[monthKey] = attAsRec;
            } else if (existingHasValidDays) {
              w.monthlyAttendance[monthKey] = mergeDailyAttendanceRecordsSafe(existingRec, attAsRec, {
                isTargetSaveMonth: false,
                preferLocalOnTie: attTs > existingTs
              }).record;
            }
          }
        });
      });
      if (leakedAttIdsToDelete.length > 0) {
        client.from("attendance_records").delete().in("id", leakedAttIdsToDelete).then(() => {
        });
      }
    }
    const healedList = list.map((w) => materializeSeasonalMonthlyAttendance(w, periodCode));
    return healedList.sort((a, b) => {
      if (typeof a.sortOrder === "number" && typeof b.sortOrder === "number" && a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return (a.code || "").localeCompare(b.code || "", void 0, { numeric: true, sensitivity: "base" });
    });
  } catch (err) {
    console.warn("[Supabase Sync] Load seasonal workers exception:", err);
    return null;
  }
};
var loadProjectsFromSupabase = async () => {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client.from("projects").select("*").order("code");
    if (error || !data || data.length === 0) return null;
    return data.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      location: d.location || "",
      investor: d.investor || "",
      contractValue: Number(d.contract_value || 0),
      laborBudget: Number(d.labor_budget || 0),
      actualLaborCost: Number(d.actual_labor_cost || 0),
      startDate: d.start_date || "",
      endDate: d.end_date || "",
      managerName: d.manager_name || "",
      status: d.status || "IN_PROGRESS",
      description: d.description || ""
    }));
  } catch {
    return null;
  }
};
var singleWorkerSyncLocks = /* @__PURE__ */ new Map();
var SEASONAL_WORKER_NOT_ON_CLOUD = "SEASONAL_WORKER_NOT_ON_CLOUD";
var syncSingleSeasonalWorkerToSupabase = async (worker, periodCode) => {
  const lockKey = String(worker.code || worker.id || "DEFAULT").trim();
  const prevLock = singleWorkerSyncLocks.get(lockKey) || Promise.resolve();
  const nextPromise = prevLock.catch(() => {
  }).then(() => executeSyncSingleSeasonalWorkerToSupabase(worker, periodCode));
  singleWorkerSyncLocks.set(lockKey, nextPromise);
  return nextPromise;
};
var executeSyncSingleSeasonalWorkerToSupabase = async (worker, periodCode) => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Ch\u01B0a c\u1EA5u h\xECnh Supabase Client." };
  try {
    const workerCode = String(worker.code || worker.id).trim();
    let existingRowId = null;
    let lookupFailed = false;
    let existingWorkerData = null;
    const existingWorkerAttMap = /* @__PURE__ */ new Map();
    let existingWorkerAttRows = [];
    try {
      const [codeRes, idRes, attRes] = await Promise.all([
        client.from("seasonal_workers").select("id, code, worker_data").eq("code", workerCode).limit(1),
        worker.id && String(worker.id) !== workerCode ? client.from("seasonal_workers").select("id, code, worker_data").eq("id", String(worker.id)).limit(1) : Promise.resolve({ data: null }),
        worker.payrollCycleType !== "TEAM" ? client.from("attendance_records").select("id, month, year, total_work_days, total_ot_hours, attendance_data, updated_at, worker_type").eq("worker_code", workerCode) : Promise.resolve({ data: null })
      ]);
      if (codeRes.error || idRes.error) {
        lookupFailed = true;
      }
      const codeMatches = codeRes.data;
      const idMatches = idRes.data;
      if (isDefaultMockSeasonalIdentity(worker.code, worker.fullName, worker.project)) {
        const sampleName = normalizeEmpName(worker.fullName);
        const belongsToRealPerson = [...codeMatches || [], ...idMatches || []].some(
          (row) => normalizeEmpName(row?.worker_data?.fullName || row?.name || "") !== sampleName
        );
        if (belongsToRealPerson) {
          const msg = "D\u1EEF li\u1EC7u th\u1EADt ch\u01B0a t\u1EA3i xong n\xEAn ch\u01B0a l\u01B0u. H\xE3y t\u1EA3i l\u1EA1i trang r\u1ED3i ch\u1EA5m c\xF4ng l\u1EA1i.";
          return { success: false, message: msg, error: msg };
        }
      }
      if (codeMatches && codeMatches.length > 0) {
        existingRowId = String(codeMatches[0].id);
        existingWorkerData = codeMatches[0].worker_data || null;
      }
      if (idMatches && idMatches.length > 0) {
        const matchedRowId = String(idMatches[0].id);
        if (existingRowId && existingRowId !== matchedRowId) {
          await client.from("seasonal_workers").delete().eq("id", matchedRowId);
        } else if (!existingRowId) {
          existingRowId = matchedRowId;
          existingWorkerData = idMatches[0].worker_data || null;
        }
      }
      if (Array.isArray(attRes.data)) {
        existingWorkerAttRows = attRes.data.filter(
          (r) => !r.worker_type || r.worker_type === "SEASONAL"
        );
        existingWorkerAttRows.forEach((r) => {
          if (r?.id && r?.year && r?.month) {
            const k = `${Number(r.year)}_${Number(r.month)}`;
            if (!existingWorkerAttMap.has(k)) {
              existingWorkerAttMap.set(k, String(r.id));
            }
          }
        });
      }
    } catch (lookupErr) {
      console.warn("[Supabase Sync] Lookup worker error:", lookupErr);
      lookupFailed = true;
    }
    if (lookupFailed) {
      return {
        success: false,
        message: "Kh\xF4ng ki\u1EC3m tra \u0111\u01B0\u1EE3c c\xF4ng nh\xE2n tr\xEAn Supabase Cloud, ch\u01B0a ghi.",
        error: "Kh\xF4ng ki\u1EC3m tra \u0111\u01B0\u1EE3c c\xF4ng nh\xE2n tr\xEAn Supabase Cloud, ch\u01B0a ghi."
      };
    }
    if (!existingRowId) {
      return {
        success: false,
        message: `C\xF4ng nh\xE2n ${workerCode} kh\xF4ng c\xF2n tr\xEAn Supabase Cloud (\u0111\xE3 b\u1ECB x\xF3a) n\xEAn kh\xF4ng ghi l\u1EA1i.`,
        error: SEASONAL_WORKER_NOT_ON_CLOUD
      };
    }
    const isLinkOnlyPayload = Boolean(worker.__isUrlFallback) && Boolean(existingWorkerData);
    if (isLinkOnlyPayload && existingWorkerData) {
      worker = {
        ...existingWorkerData,
        code: workerCode,
        monthlyAttendance: {
          ...existingWorkerData.monthlyAttendance || {},
          ...worker.monthlyAttendance || {}
        }
      };
      delete worker.__isUrlFallback;
    }
    if (existingWorkerData) delete existingWorkerData.__isUrlFallback;
    const canonicalId = existingRowId || worker.id || workerCode;
    const samePerson = existingWorkerData && normalizeEmpName(existingWorkerData.fullName) === normalizeEmpName(worker.fullName);
    if (samePerson && existingWorkerData) {
      worker = applyNewerCloudCycle(worker, existingWorkerData);
    }
    const targetMonthKey = parsePeriodCodeToMonthKey(periodCode);
    const cleanedExisting = samePerson && existingWorkerData ? materializeSeasonalMonthlyAttendance(existingWorkerData) : void 0;
    const cleanedLocal = materializeSeasonalMonthlyAttendance(worker);
    const mergedMonthlyAttendance = {
      ...cleanedExisting?.monthlyAttendance || {}
    };
    if (worker.payrollCycleType !== "TEAM") {
      existingWorkerAttRows.forEach((att) => {
        if (isPhantomAutoSeasonalRecord(att) || !isValidDailyAttendanceMap(att.attendance_data)) return;
        const mNum = Number(att.month);
        const yNum = Number(att.year);
        const mKey = `${yNum}-${String(mNum).padStart(2, "0")}`;
        const attAsRec = {
          monthKey: mKey,
          month: mNum,
          year: yNum,
          totalWorkDays: Number(att.total_work_days || 0),
          totalOtHours: Number(att.total_ot_hours || 0),
          days: att.attendance_data,
          lastSubmittedAt: att.updated_at,
          submittedBy: "WORKER"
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
      const rawNewRec = worker.monthlyAttendance?.[mKey] || newRec;
      const isTargetSaveMonth = Boolean(targetMonthKey && mKey === targetMonthKey);
      const mergeRes = mergeDailyAttendanceRecordsSafe(oldRec, rawNewRec, {
        isTargetSaveMonth,
        preferLocalOnTie: true,
        defaultSubmittedBy: rawNewRec?.submittedBy || "MANUAL_USER"
      });
      mergedMonthlyAttendance[mKey] = mergeRes.record;
      if (mergeRes.didMerge) {
        didDayLevelMerge = true;
      }
    });
    const mergedPeriodRecords = archiveTeamVouchersInPeriodRecords(
      {
        ...archiveTeamVouchersInPeriodRecords(cleanedExisting?.periodRecords, cleanedExisting),
        ...archiveTeamVouchersInPeriodRecords(cleanedLocal.periodRecords, cleanedLocal)
      },
      worker
    );
    const effectiveDailyRate = worker.payrollCycleType === "TEAM" ? 0 : Number(worker.dailyRate || existingWorkerData?.dailyRate || 0);
    Object.keys(mergedPeriodRecords).forEach((k) => {
      const r = mergedPeriodRecords[k];
      if (!r) return;
      const isTeamRec = isTeamPeriodKey(k) || r.cycleType === "TEAM" || worker.payrollCycleType === "TEAM" && k.endsWith("_MONTH");
      if (isTeamRec && Array.isArray(r.teamVouchers)) {
        const vouchers = r.teamVouchers;
        const hasV = vouchers.length > 0;
        const sSal = vouchers.reduce((s2, v) => s2 + Math.max(0, Number(v?.salaryByDays || 0)), 0);
        const sBon = vouchers.reduce((s2, v) => s2 + Math.max(0, Number(v?.otherBonus || 0)), 0);
        const sAdv = vouchers.reduce((s2, v) => s2 + Math.max(0, Number(v?.advancePayment || 0)), 0);
        const totInc2 = sSal + sBon;
        const tax2 = !(r.hasTaxCommitment ?? true) && totInc2 >= 2e6 ? Math.round(totInc2 * 0.1) : 0;
        const totDed2 = tax2 + sAdv;
        const latestV = hasV ? vouchers[vouchers.length - 1] : void 0;
        mergedPeriodRecords[k] = {
          ...r,
          cycleType: "TEAM",
          isRecorded: hasV,
          project: latestV?.project || r.project,
          paymentDate: latestV?.paymentDate || r.paymentDate,
          dailyRate: 0,
          actualWorkDays: hasV ? 1 : 0,
          salaryByDays: sSal,
          overtimePay: 0,
          otherBonus: sBon,
          totalIncome: totInc2,
          personalIncomeTax: tax2,
          advancePayment: sAdv,
          totalDeductions: totDed2,
          netSalary: Math.max(0, totInc2 - totDed2),
          teamVouchers: vouchers
        };
        return;
      }
      if (isTeamRec) {
        const legacySal = r.salaryByDays !== void 0 && r.salaryByDays > 0 ? Number(r.salaryByDays) : Number(r.dailyRate || 0);
        const workDays2 = legacySal > 0 && (Number(r.actualWorkDays || 0) > 0 || r.isRecorded) ? 1 : 0;
        const sByDays2 = workDays2 > 0 ? Math.round(legacySal) : 0;
        const totInc2 = sByDays2 + Number(r.mealAllowance || 0) + Number(r.travelSafetyAllowance || 0) + Number(r.otherBonus || 0);
        const tax2 = !(r.hasTaxCommitment ?? true) && totInc2 >= 2e6 ? Math.round(totInc2 * 0.1) : 0;
        const totDed2 = tax2 + Number(r.advancePayment || 0);
        mergedPeriodRecords[k] = {
          ...r,
          cycleType: "TEAM",
          dailyRate: 0,
          actualWorkDays: workDays2,
          salaryByDays: sByDays2,
          overtimeHours: 0,
          overtimePay: 0,
          totalIncome: totInc2,
          personalIncomeTax: tax2,
          totalDeductions: totDed2,
          netSalary: Math.max(0, totInc2 - totDed2)
        };
        return;
      }
      const recRate = effectiveDailyRate > 0 ? effectiveDailyRate : Number(r.dailyRate || 0);
      const workDays = Number(r.actualWorkDays || 0);
      const sByDays = workDays > 0 ? Math.round(recRate * workDays) : 0;
      const otPay = Math.round(recRate / 8 * Number(r.overtimeHours || 0) * 1.5);
      const totInc = sByDays + otPay + Number(r.mealAllowance || 0) + Number(r.travelSafetyAllowance || 0) + Number(r.otherBonus || 0);
      const tax = !(r.hasTaxCommitment ?? true) && totInc >= 2e6 ? Math.round(totInc * 0.1) : 0;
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
        netSalary: Math.max(0, totInc - totDed)
      };
    });
    const sortOrder = typeof worker.sortOrder === "number" ? worker.sortOrder : typeof existingWorkerData?.sortOrder === "number" ? existingWorkerData.sortOrder : 99;
    const hasExplicitBankEdit = Boolean(worker.bankUpdatedAt);
    const effectiveBankAccount = hasExplicitBankEdit ? String(worker.bankAccount || "").trim() : String(worker.bankAccount || existingWorkerData?.bankAccount || "").trim();
    const effectiveBankName = hasExplicitBankEdit ? String(worker.bankName || "").trim() : String(worker.bankName || existingWorkerData?.bankName || "Vietcombank").trim();
    const effectivePaymentMethod = hasExplicitBankEdit ? worker.paymentMethod || "BANK" : worker.paymentMethod || existingWorkerData?.paymentMethod || "BANK";
    const isPlaceholderPayload = Boolean(worker.__isUrlFallback) || worker.payrollCycleType !== "TEAM" && Number(worker.dailyRate || 0) === 0 && Number(existingWorkerData?.dailyRate || 0) > 0;
    const hasAnyAttendanceDays = Object.values(mergedMonthlyAttendance).some(
      (mRec) => mRec && (isValidDailyAttendanceMap(mRec.days) || Number(mRec.totalWorkDays || 0) > 0 || Number(mRec.totalOtHours || 0) > 0)
    );
    const nowSaveTs = Date.now();
    const nowSaveIso = new Date(nowSaveTs).toISOString();
    let mergedWorker = materializeSeasonalMonthlyAttendance(
      {
        ...isPlaceholderPayload ? { ...worker, ...existingWorkerData || {} } : { ...existingWorkerData || {}, ...worker },
        id: String(canonicalId),
        code: workerCode,
        fullName: existingWorkerData?.fullName || worker.fullName || "C\xF4ng nh\xE2n",
        trade: isPlaceholderPayload ? existingWorkerData?.trade || worker.trade || "" : worker.trade || existingWorkerData?.trade || "",
        project: worker.project || existingWorkerData?.project || "",
        teamName: isPlaceholderPayload ? existingWorkerData?.teamName || worker.teamName || "" : worker.teamName || existingWorkerData?.teamName || "",
        phone: isPlaceholderPayload ? String(existingWorkerData?.phone || "") : String(worker.phone || existingWorkerData?.phone || ""),
        idCard: isPlaceholderPayload ? String(existingWorkerData?.idCard || "") : String(worker.idCard || existingWorkerData?.idCard || ""),
        mealAllowance: isPlaceholderPayload ? Number(existingWorkerData?.mealAllowance || 0) : Number(worker.mealAllowance ?? existingWorkerData?.mealAllowance ?? 0),
        travelSafetyAllowance: isPlaceholderPayload ? Number(existingWorkerData?.travelSafetyAllowance || 0) : Number(worker.travelSafetyAllowance ?? existingWorkerData?.travelSafetyAllowance ?? 0),
        otherBonus: isPlaceholderPayload ? Number(existingWorkerData?.otherBonus || 0) : Number(worker.otherBonus ?? existingWorkerData?.otherBonus ?? 0),
        advancePayment: isPlaceholderPayload ? Number(existingWorkerData?.advancePayment || 0) : Number(worker.advancePayment ?? existingWorkerData?.advancePayment ?? 0),
        hasTaxCommitment: existingWorkerData?.hasTaxCommitment ?? worker.hasTaxCommitment ?? true,
        bankAccount: effectiveBankAccount,
        bankName: effectiveBankName,
        paymentMethod: effectivePaymentMethod,
        dailyRate: worker.payrollCycleType === "TEAM" ? 0 : effectiveDailyRate > 0 ? effectiveDailyRate : Number(worker.dailyRate || 0),
        actualWorkDays: worker.actualWorkDays !== void 0 ? Number(worker.actualWorkDays || 0) : Number(existingWorkerData?.actualWorkDays || 0),
        overtimeHours: worker.overtimeHours !== void 0 ? Number(worker.overtimeHours || 0) : Number(existingWorkerData?.overtimeHours || 0),
        selectedForAttendance: hasAnyAttendanceDays || Number(worker.actualWorkDays || 0) > 0 || Number(worker.overtimeHours || 0) > 0 || Boolean(worker.selectedForAttendance),
        updatedAt: nowSaveTs,
        sortOrder,
        monthlyAttendance: mergedMonthlyAttendance,
        periodRecords: mergedPeriodRecords
      },
      periodCode
    );
    if ((didDayLevelMerge || isLinkOnlyPayload) && mergedWorker.payrollCycleType !== "TEAM") {
      const pMatch = String(periodCode || "").match(/^(\d{1,2})\/(\d{4})$/);
      const activeM = pMatch ? Number(pMatch[1]) : Number(mergedWorker.attendanceMonth || 11);
      const activeY = pMatch ? Number(pMatch[2]) : Number(mergedWorker.attendanceYear || 2026);
      mergedWorker = syncSeasonalWorkerForMonth(mergedWorker, activeM, activeY);
    }
    const payload = {
      id: String(canonicalId),
      code: String(workerCode),
      name: String(mergedWorker.fullName || "C\xF4ng nh\xE2n"),
      trade: String(mergedWorker.trade || ""),
      skill_level: String(mergedWorker.skillLevel || ""),
      project: String(mergedWorker.project || ""),
      team_name: String(mergedWorker.teamName || ""),
      phone: String(mergedWorker.phone || ""),
      id_card: String(mergedWorker.idCard || ""),
      bank_account: String(mergedWorker.bankAccount || ""),
      bank_name: String(mergedWorker.bankName || ""),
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
      payment_method: String(mergedWorker.paymentMethod || "BANK"),
      payroll_cycle_type: String(mergedWorker.payrollCycleType || "1_WEEK"),
      status: String(mergedWorker.status || "ACTIVE"),
      net_salary: Number(mergedWorker.netSalary || 0),
      period_code: String(periodCode || getCurrentPeriodCodeFallback()),
      sort_order: sortOrder,
      worker_data: mergedWorker,
      updated_at: nowSaveIso
    };
    const minimalPayload = {
      id: String(canonicalId),
      code: String(workerCode),
      name: String(mergedWorker.fullName || "C\xF4ng nh\xE2n"),
      trade: String(mergedWorker.trade || ""),
      project: String(mergedWorker.project || ""),
      bank_account: String(mergedWorker.bankAccount || ""),
      bank_name: String(mergedWorker.bankName || ""),
      daily_rate: Number(mergedWorker.dailyRate || 0),
      worker_data: mergedWorker,
      updated_at: nowSaveIso
    };
    const ultraMinimalPayload = {
      id: String(canonicalId),
      code: String(workerCode),
      name: String(mergedWorker.fullName || "C\xF4ng nh\xE2n"),
      worker_data: mergedWorker,
      updated_at: nowSaveIso
    };
    let workerWriteOk = false;
    let lastWorkerErr = null;
    const checkSingleWrite = (res) => {
      if (res.error) return { error: res.error };
      if (Array.isArray(res.data) && res.data.length === 0) {
        return { error: { message: "Supabase kh\xF4ng ghi nh\u1EADn d\xF2ng n\xE0o \u1EDF b\u1EA3ng seasonal_workers (ki\u1EC3m tra RLS Policy)." } };
      }
      return { error: null };
    };
    const attempts = [
      async () => checkSingleWrite(await client.from("seasonal_workers").upsert(payload, { onConflict: "id" }).select("id")),
      async () => checkSingleWrite(await client.from("seasonal_workers").upsert(minimalPayload, { onConflict: "id" }).select("id")),
      async () => checkSingleWrite(await client.from("seasonal_workers").upsert(ultraMinimalPayload, { onConflict: "id" }).select("id")),
      async () => checkSingleWrite(await client.from("seasonal_workers").upsert(ultraMinimalPayload, { onConflict: "code" }).select("id")),
      async () => {
        const res = await client.from("seasonal_workers").update({ worker_data: mergedWorker, updated_at: nowSaveIso }).eq("code", workerCode).select("id");
        if (res.error) return { error: res.error };
        if (!Array.isArray(res.data) || res.data.length === 0) {
          return { error: { message: `Kh\xF4ng t\xECm th\u1EA5y m\xE3 ${workerCode} \u0111\u1EC3 c\u1EADp nh\u1EADt tr\xEAn Supabase.` } };
        }
        return { error: null };
      }
    ];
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
    if (mergedWorker.monthlyAttendance && mergedWorker.payrollCycleType !== "TEAM") {
      const attBatch = [];
      Object.entries(mergedWorker.monthlyAttendance).forEach(([mKey, mRec]) => {
        const my = extractMonthYearFromKeyOrRec(mKey, mRec);
        if (!mRec || !my) return;
        const hasValidDays = isValidDailyAttendanceMap(mRec.days);
        const isTargetMonth = Boolean(targetMonthKey && mKey === targetMonthKey);
        if (!hasValidDays && !isTargetMonth) return;
        const mStr = String(my.month).padStart(2, "0");
        const attId = existingWorkerAttMap.get(`${my.year}_${my.month}`) || `ATT-SEA-${my.year}-${mStr}-${workerCode}`;
        attBatch.push({
          id: attId,
          worker_type: "SEASONAL",
          worker_code: workerCode,
          worker_name: String(mergedWorker.fullName || "C\xF4ng nh\xE2n"),
          project_code: String(mergedWorker.project || ""),
          month: my.month,
          year: my.year,
          period_key: `${mStr}/${my.year}`,
          total_work_days: Number(mRec.totalWorkDays || 0),
          total_ot_hours: Number(mRec.totalOtHours || 0),
          attendance_data: hasValidDays ? mRec.days : {},
          updated_at: mRec.lastSubmittedAt || nowSaveIso
        });
      });
      if (attBatch.length > 0) {
        await upsertAttendanceRecordsSafe(client, attBatch);
      }
    }
    await workerWritePromise;
    if (!workerWriteOk) {
      const errMsg = lastWorkerErr?.message || "Kh\xF4ng th\u1EC3 ghi d\u1EEF li\u1EC7u ch\u1EA5m c\xF4ng l\xEAn Supabase.";
      console.error("[Supabase Sync] syncSingleSeasonalWorker failed:", errMsg);
      return { success: false, message: errMsg, error: errMsg };
    }
    try {
      localStorage.setItem("supabase_last_synced_at", nowSaveIso);
    } catch {
    }
    notifyCloudSyncInstant(["seasonal_workers"], true);
    return {
      success: true,
      message: "\u0110\xE3 l\u01B0u c\xF4ng nh\xE2n th\u1EDDi v\u1EE5 l\xEAn Supabase.",
      mergedWorker
    };
  } catch (e) {
    console.error("[Supabase Sync] syncSingleSeasonalWorker exception:", e);
    return { success: false, message: e.message || String(e), error: e.message };
  }
};
var EMPLOYEE_NOT_ON_CLOUD = "EMPLOYEE_NOT_ON_CLOUD";
var syncSingleEmployeeToSupabase = async (employee, periodCode) => {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Ch\u01B0a c\u1EA5u h\xECnh Supabase Client." };
  try {
    const empCode = String(employee.code || employee.id).trim();
    let existingRowId = null;
    let empLookupFailed = false;
    let existingEmpData = null;
    const existingEmpAttMap = /* @__PURE__ */ new Map();
    let existingEmpAttRows = [];
    try {
      const [codeRes, idRes, attRes] = await Promise.all([
        client.from("employees").select("id, code, employee_data").eq("code", empCode).limit(1),
        employee.id && String(employee.id) !== empCode ? client.from("employees").select("id, code, employee_data").eq("id", String(employee.id)).limit(1) : Promise.resolve({ data: null }),
        client.from("attendance_records").select("id, month, year, total_work_days, total_ot_hours, attendance_data, updated_at, worker_type").eq("worker_code", empCode)
      ]);
      if (codeRes.error || idRes.error) {
        empLookupFailed = true;
      }
      if (codeRes.data && codeRes.data.length > 0) {
        existingRowId = codeRes.data[0].id;
        existingEmpData = codeRes.data[0].employee_data;
      } else if (idRes.data && idRes.data.length > 0) {
        existingRowId = idRes.data[0].id;
        existingEmpData = idRes.data[0].employee_data;
      }
      if (Array.isArray(attRes.data)) {
        existingEmpAttRows = attRes.data.filter(
          (r) => !r.worker_type || r.worker_type === "PERMANENT"
        );
        existingEmpAttRows.forEach((r) => {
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
    if (empLookupFailed) {
      return {
        success: false,
        message: "Kh\xF4ng ki\u1EC3m tra \u0111\u01B0\u1EE3c nh\xE2n vi\xEAn tr\xEAn Supabase Cloud, ch\u01B0a ghi.",
        error: "Kh\xF4ng ki\u1EC3m tra \u0111\u01B0\u1EE3c nh\xE2n vi\xEAn tr\xEAn Supabase Cloud, ch\u01B0a ghi."
      };
    }
    if (!existingRowId) {
      return {
        success: false,
        message: `Nh\xE2n vi\xEAn ${empCode} kh\xF4ng c\xF2n tr\xEAn Supabase Cloud (\u0111\xE3 b\u1ECB x\xF3a) n\xEAn kh\xF4ng ghi l\u1EA1i.`,
        error: EMPLOYEE_NOT_ON_CLOUD
      };
    }
    const canonicalId = existingRowId || String(employee.id || empCode);
    try {
      if (employee.id && String(employee.id) !== String(canonicalId)) {
        await client.from("employees").delete().eq("id", String(employee.id));
      }
    } catch {
    }
    const cleanedExisting = existingEmpData ? sanitizeEmployeeMonthlyAttendance(existingEmpData) : void 0;
    const cleanedLocal = sanitizeEmployeeMonthlyAttendance(employee);
    const samePerson = cleanedExisting && normalizeEmpName(cleanedExisting.fullName) === normalizeEmpName(cleanedLocal.fullName);
    const targetEmpMonthKey = parsePeriodCodeToMonthKey(periodCode);
    const mergedMonthly = samePerson ? { ...cleanedExisting?.monthlyAttendance || {} } : {};
    existingEmpAttRows.forEach((att) => {
      if (!isValidDailyAttendanceMap(att.attendance_data)) return;
      const mNum = Number(att.month);
      const yNum = Number(att.year);
      const mKey = `${yNum}-${String(mNum).padStart(2, "0")}`;
      const attAsRec = {
        monthKey: mKey,
        month: mNum,
        year: yNum,
        totalWorkDays: Number(att.total_work_days || 0),
        totalOtHours: Number(att.total_ot_hours || 0),
        days: att.attendance_data,
        lastSubmittedAt: att.updated_at,
        submittedBy: "WORKER"
      };
      mergedMonthly[mKey] = mergeDailyAttendanceRecordsSafe(mergedMonthly[mKey], attAsRec, {
        isTargetSaveMonth: false,
        preferLocalOnTie: false
      }).record;
    });
    Object.entries(cleanedLocal.monthlyAttendance || {}).forEach(([mKey, rawLocalRec]) => {
      if (!rawLocalRec) return;
      const originalRaw = employee.monthlyAttendance?.[mKey] || rawLocalRec;
      const isTargetSaveMonth = Boolean(targetEmpMonthKey && mKey === targetEmpMonthKey);
      mergedMonthly[mKey] = mergeDailyAttendanceRecordsSafe(mergedMonthly[mKey], originalRaw, {
        isTargetSaveMonth,
        preferLocalOnTie: true,
        defaultSubmittedBy: originalRaw?.submittedBy || "MANUAL_USER"
      }).record;
    });
    const mergedEmployee = sanitizeEmployeeMonthlyAttendance({
      ...samePerson ? cleanedExisting || {} : {},
      ...cleanedLocal,
      id: String(canonicalId),
      code: empCode,
      updatedAt: Date.now(),
      monthlyAttendance: mergedMonthly,
      periodRecords: samePerson ? {
        ...cleanedExisting?.periodRecords || {},
        ...cleanedLocal.periodRecords || {}
      } : cleanedLocal.periodRecords || {}
    });
    const payload = {
      id: String(canonicalId),
      code: empCode,
      name: String(mergedEmployee.fullName || "Nh\xE2n vi\xEAn"),
      title: String(mergedEmployee.title || ""),
      department: String(mergedEmployee.department || "Ph\xF2ng ban"),
      phone: String(mergedEmployee.phone || ""),
      email: String(mergedEmployee.email || ""),
      tax_code: String(mergedEmployee.taxCode || ""),
      id_card: String(mergedEmployee.idCard || ""),
      bank_account: String(mergedEmployee.bankAccount || ""),
      bank_name: String(mergedEmployee.bankName || ""),
      join_date: String(mergedEmployee.joinDate || ""),
      status: String(mergedEmployee.status || "ACTIVE"),
      contract_type: String(mergedEmployee.contractType || ""),
      salary_type: String(mergedEmployee.salaryType || "MONTHLY"),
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
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    let { error } = await client.from("employees").upsert(payload, {
      onConflict: "id"
    });
    if (error) {
      const retry = await client.from("employees").upsert(payload, {
        onConflict: "code"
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
        updated_at: payload.updated_at
      };
      let { error: minErr } = await client.from("employees").upsert(minimalPayload, {
        onConflict: "id"
      });
      if (minErr) {
        const retryMinCode = await client.from("employees").upsert(minimalPayload, {
          onConflict: "code"
        });
        minErr = retryMinCode.error;
      }
      if (minErr) {
        const ultraPayload = {
          id: payload.id,
          code: payload.code,
          name: payload.name,
          employee_data: payload.employee_data,
          updated_at: payload.updated_at
        };
        let ultraRes = await client.from("employees").upsert(ultraPayload, { onConflict: "id" });
        if (ultraRes.error) {
          ultraRes = await client.from("employees").upsert(ultraPayload, { onConflict: "code" });
        }
        minErr = ultraRes.error;
      }
      if (minErr) {
        const retryUpdate = await client.from("employees").update({
          employee_data: payload.employee_data,
          updated_at: payload.updated_at
        }).eq("code", empCode).select("id");
        if (retryUpdate.error) {
          minErr = retryUpdate.error;
        } else if (!Array.isArray(retryUpdate.data) || retryUpdate.data.length === 0) {
          const insertRes = await client.from("employees").insert({
            id: payload.id,
            code: payload.code,
            employee_data: payload.employee_data,
            updated_at: payload.updated_at
          });
          minErr = insertRes.error;
        } else {
          minErr = null;
        }
      }
      error = minErr;
    }
    if (error) {
      console.error("syncSingleEmployee error:", error);
      return { success: false, message: error.message, error: error.message };
    }
    if (mergedEmployee.monthlyAttendance) {
      const attBatch = [];
      Object.entries(mergedEmployee.monthlyAttendance).forEach(([mKey, mRec]) => {
        const my = extractMonthYearFromKeyOrRec(mKey, mRec);
        if (!mRec || !my) return;
        const hasValidDays = isValidDailyAttendanceMap(mRec.days);
        const isTargetMonth = Boolean(targetEmpMonthKey && mKey === targetEmpMonthKey);
        if (!hasValidDays && !isTargetMonth) return;
        const mStr = String(my.month).padStart(2, "0");
        const attId = existingEmpAttMap.get(`${my.year}_${my.month}`) || `ATT-EMP-${my.year}-${mStr}-${empCode}`;
        attBatch.push({
          id: attId,
          worker_type: "PERMANENT",
          worker_code: empCode,
          worker_name: String(mergedEmployee.fullName || "Nh\xE2n vi\xEAn"),
          project_code: String(mergedEmployee.department || ""),
          month: my.month,
          year: my.year,
          period_key: `${mStr}/${my.year}`,
          total_work_days: Number(mRec.totalWorkDays || 0),
          total_ot_hours: Number(mRec.totalOtHours || 0),
          attendance_data: hasValidDays ? mRec.days : {},
          updated_at: mRec.lastSubmittedAt || (/* @__PURE__ */ new Date()).toISOString()
        });
      });
      if (attBatch.length > 0) {
        await upsertAttendanceRecordsSafe(client, attBatch);
      }
    }
    localStorage.setItem("supabase_last_synced_at", (/* @__PURE__ */ new Date()).toISOString());
    notifyCloudSyncInstant(["employees"], true);
    return {
      success: true,
      message: "\u0110\xE3 l\u01B0u nh\xE2n vi\xEAn l\xEAn Supabase.",
      mergedEmployee
    };
  } catch (e) {
    return { success: false, message: e.message || String(e), error: e.message };
  }
};
var CLIENT_SYNC_INSTANCE_ID = `pnc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
var sharedRealtimeChannel = null;
var sharedRealtimeReady = false;
var realtimeSubscribers = /* @__PURE__ */ new Set();
function teardownSharedRealtimeChannel() {
  if (sharedRealtimeChannel && cachedClient) {
    try {
      cachedClient.removeChannel(sharedRealtimeChannel);
    } catch {
    }
  }
  sharedRealtimeChannel = null;
  sharedRealtimeReady = false;
}
function ensureSharedRealtimeChannel() {
  const client = getSupabaseClient();
  if (!client) return null;
  if (sharedRealtimeChannel) return sharedRealtimeChannel;
  try {
    const notifyAll = (tbl, ev, pl) => {
      realtimeSubscribers.forEach((cb) => {
        try {
          cb(tbl, ev, pl);
        } catch {
        }
      });
    };
    const channel = client.channel("pncons-global-sync-v1", {
      config: {
        broadcast: { self: false }
      }
    }).on("broadcast", { event: "pncons_saved" }, (msg) => {
      const sender = msg?.payload?.senderId;
      if (sender && sender === CLIENT_SYNC_INSTANCE_ID) return;
      notifyAll("company_config", "BROADCAST", msg?.payload || {});
    }).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "seasonal_workers" },
      (payload) => notifyAll("seasonal_workers", payload.eventType, { tables: ["seasonal_workers"], raw: payload })
    ).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "attendance_records" },
      (payload) => notifyAll("seasonal_workers", payload.eventType, { tables: ["employees", "seasonal_workers"], raw: payload })
    ).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "employees" },
      (payload) => notifyAll("employees", payload.eventType, { tables: ["employees"], raw: payload })
    ).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "company_config" },
      (payload) => notifyAll("company_config", payload.eventType, { tables: ["company_config"], raw: payload })
    ).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "salary_advances" },
      (payload) => notifyAll("seasonal_workers", payload.eventType, { tables: ["salary_advances"], raw: payload })
    ).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "projects" },
      (payload) => notifyAll("company_config", payload.eventType, { tables: ["projects"], raw: payload })
    ).on(
      "postgres_changes",
      { event: "*", schema: "public", table: "team_workers" },
      (payload) => notifyAll("company_config", payload.eventType, { tables: ["team_workers"], raw: payload })
    ).subscribe((status2) => {
      sharedRealtimeReady = status2 === "SUBSCRIBED";
    });
    sharedRealtimeChannel = channel;
    return channel;
  } catch (err) {
    console.warn("Failed to create shared Supabase Realtime channel:", err);
    return null;
  }
}
var notifyCloudSyncInstant = (changedTables = ["all"], alsoBumpCompanyConfigStamp = false) => {
  const client = getSupabaseClient();
  if (!client) return;
  if (alsoBumpCompanyConfigStamp) {
    Promise.resolve(
      client.from("company_config").update({ updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", "default")
    ).catch(() => {
    });
  }
  if (typeof window === "undefined") return;
  try {
    const ch = ensureSharedRealtimeChannel();
    if (ch && sharedRealtimeReady) {
      ch.send({
        type: "broadcast",
        event: "pncons_saved",
        payload: {
          ts: Date.now(),
          senderId: CLIENT_SYNC_INSTANCE_ID,
          tables: changedTables
        }
      }).catch(() => {
      });
    }
  } catch {
  }
};
var MOCK_SEASONAL_IDENTITY_MAP = new Map(
  initialSeasonalWorkers.map((w) => [
    String(w.code || "").trim().toUpperCase(),
    {
      nameNorm: normalizeEmpName(w.fullName || ""),
      projNorm: normalizeEmpName(w.project || "")
    }
  ])
);
var MOCK_SEASONAL_NAMES = new Set(
  initialSeasonalWorkers.map((w) => normalizeEmpName(w.fullName || "")).filter(Boolean)
);
var MOCK_SEASONAL_PROJECTS = new Set(
  initialSeasonalWorkers.map((w) => normalizeEmpName(w.project || "")).filter(Boolean)
);
var isDefaultMockSeasonalIdentity = (code, fullName, project) => {
  const normName = normalizeEmpName(fullName || "");
  if (!normName) return false;
  const normCode = String(code || "").trim().toUpperCase();
  const matched = MOCK_SEASONAL_IDENTITY_MAP.get(normCode);
  if (matched && matched.nameNorm === normName) {
    return true;
  }
  if (MOCK_SEASONAL_NAMES.has(normName)) {
    const normProj = normalizeEmpName(project || "");
    if (!normProj || MOCK_SEASONAL_PROJECTS.has(normProj)) {
      return true;
    }
  }
  return false;
};
var CLOUD_BACKUP_TABLES = [
  "company_config",
  "employees",
  "seasonal_workers",
  "team_workers",
  "projects",
  "payroll_records",
  "salary_advances",
  "attendance_records"
];
var HISTORY_RESTORABLE_TABLES = [
  ...CLOUD_BACKUP_TABLES,
  "hr_person_profiles",
  "hr_documents",
  "hr_document_files",
  "hr_project_requirements"
];
var isMissingLockTable = (msg) => /pncons_period_locks|does not exist|schema cache/i.test(msg || "");
var loadPeriodLocks = async () => {
  const client = getSupabaseClient();
  if (!client) return { success: false, locks: [], error: "Ch\u01B0a c\u1EA5u h\xECnh Supabase." };
  const { data, error } = await client.from("pncons_period_locks").select("id, label, cycle_type, dates, worker_codes, snapshot, locked_at");
  if (error) return { success: false, locks: [], error: error.message, missingTable: isMissingLockTable(error.message) };
  return { success: true, locks: data || [] };
};

// src/services/hrRecordsService.ts
var s = (v) => v === null || v === void 0 || v === "" ? void 0 : String(v);
var dateOnly = (v) => v ? String(v).slice(0, 10) : void 0;
var NON_SAFETY_DOC_TYPES = /* @__PURE__ */ new Set(["CCCD", "HDLD", "KHAC"]);
var loadSafetyDocs = async (type, workerCode) => {
  const client = isSupabaseConfigured() ? getSupabaseClient() : null;
  if (!client || !workerCode) return { ok: false };
  try {
    const [people, types] = await Promise.all([
      client.from(type === "PERMANENT" ? "employees" : "seasonal_workers").select("id").eq("code", workerCode),
      client.from("hr_document_types").select("code,name,sort_order").eq("is_active", true).order("sort_order")
    ]);
    if (people.error || types.error || !people.data?.length) return { ok: false };
    const docs = await client.from("hr_documents").select("id,doc_type,doc_name,issue_date,expiry_date").eq("person_type", type).in("person_id", people.data.map((p) => String(p.id))).eq("is_deleted", false).is("replaced_by", null);
    if (docs.error) return { ok: false };
    const safetyTypes = types.data.filter((t) => !NON_SAFETY_DOC_TYPES.has(t.code));
    const result = [];
    const missing = [];
    for (const t of safetyTypes) {
      const rows = docs.data.filter((d) => d.doc_type === t.code);
      if (rows.length === 0) missing.push(t.name);
      for (const r of rows) {
        result.push({ id: String(r.id), name: s(r.doc_name) || t.name, issueDate: dateOnly(r.issue_date), expiryDate: dateOnly(r.expiry_date) });
      }
    }
    return { ok: true, docs: result, missing };
  } catch {
    return { ok: false };
  }
};

// src/services/authService.ts
var PERMISSION_DEFS = [
  { key: "HR", label: "0. H\u1ED3 s\u01A1 nh\xE2n s\u1EF1", group: "H\u1ED3 s\u01A1 nh\xE2n s\u1EF1" },
  { key: "PERM_LIST", label: "1.1 Danh s\xE1ch NV ch\xEDnh th\u1EE9c", group: "Nh\xE2n vi\xEAn ch\xEDnh th\u1EE9c" },
  { key: "PERM_ATTENDANCE", label: "1.2 Ch\u1EA5m c\xF4ng ch\xEDnh th\u1EE9c", group: "Nh\xE2n vi\xEAn ch\xEDnh th\u1EE9c" },
  { key: "PERM_PAYROLL", label: "1.3 B\u1EA3n l\u01B0\u01A1ng ch\xEDnh th\u1EE9c", group: "Nh\xE2n vi\xEAn ch\xEDnh th\u1EE9c" },
  { key: "PERM_ADVANCES", label: "1.4 \u1EE8ng l\u01B0\u01A1ng ch\xEDnh th\u1EE9c", group: "Nh\xE2n vi\xEAn ch\xEDnh th\u1EE9c" },
  { key: "SEA_LIST", label: "2.1 Danh s\xE1ch th\u1EDDi v\u1EE5", group: "Nh\xE2n vi\xEAn th\u1EDDi v\u1EE5" },
  { key: "SEA_ATTENDANCE", label: "2.2 Ch\u1EA5m c\xF4ng th\u1EDDi v\u1EE5", group: "Nh\xE2n vi\xEAn th\u1EDDi v\u1EE5" },
  { key: "SEA_PAYROLL", label: "2.3 B\u1EA3n l\u01B0\u01A1ng th\u1EDDi v\u1EE5", group: "Nh\xE2n vi\xEAn th\u1EDDi v\u1EE5" },
  { key: "SEA_ADVANCES", label: "2.4 \u1EE8ng l\u01B0\u01A1ng th\u1EDDi v\u1EE5", group: "Nh\xE2n vi\xEAn th\u1EDDi v\u1EE5" },
  { key: "FINANCIAL_REPORT", label: "3. B\xE1o c\xE1o t\xE0i ch\xEDnh", group: "Kh\xE1c" },
  { key: "PROJECTS", label: "4. D\u1EF1 \xE1n c\xF4ng tr\xECnh", group: "Kh\xE1c" },
  { key: "DATA_AUDIT", label: "5. Ki\u1EC3m tra d\u1EEF li\u1EC7u", group: "Kh\xE1c" },
  { key: "SETTINGS", label: "C\xE0i \u0111\u1EB7t (Cloud, Zalo, C\xF4ng ty, Ch\u1EA5m c\xF4ng di \u0111\u1ED9ng)", group: "Kh\xE1c" }
];
var ALL_PERMISSIONS = PERMISSION_DEFS.map((p) => p.key);
var ROLE_DEFS = {
  ADMIN: {
    label: "Qu\u1EA3n tr\u1ECB",
    description: "To\xE0n quy\u1EC1n, \u0111\u01B0\u1EE3c qu\u1EA3n l\xFD t\xE0i kho\u1EA3n & ph\xE2n quy\u1EC1n",
    defaults: ALL_PERMISSIONS
  },
  KE_TOAN: {
    label: "K\u1EBF to\xE1n",
    description: "H\u1ED3 s\u01A1, ch\u1EA5m c\xF4ng, l\u01B0\u01A1ng, \u1EE9ng, d\u1EF1 \xE1n, b\xE1o c\xE1o (kh\xF4ng v\xE0o C\xE0i \u0111\u1EB7t)",
    defaults: ALL_PERMISSIONS.filter((k) => k !== "SETTINGS")
  },
  CHAM_CONG: {
    label: "Ch\u1EA5m c\xF4ng",
    description: "Ch\u1EC9 danh s\xE1ch nh\xE2n s\u1EF1, ch\u1EA5m c\xF4ng v\xE0 d\u1EF1 \xE1n (kh\xF4ng xem l\u01B0\u01A1ng)",
    defaults: ["PERM_LIST", "PERM_ATTENDANCE", "SEA_LIST", "SEA_ATTENDANCE", "PROJECTS"]
  },
  TUY_CHINH: {
    label: "T\xF9y ch\u1EC9nh",
    description: "T\u1EF1 ch\u1ECDn t\u1EEBng sheet \u0111\u01B0\u1EE3c xem",
    defaults: []
  }
};
var K256 = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var sha256Hex = (message) => {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const totalLen = bytes.length + 9 + 63 >> 6 << 6;
  const buf = new Uint8Array(totalLen);
  buf.set(bytes);
  buf[bytes.length] = 128;
  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 4294967296));
  view.setUint32(totalLen - 4, bitLen >>> 0);
  const h = new Uint32Array([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => x >>> n | x << 32 - n;
  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = e & f ^ ~e & g;
      const t1 = hh + S1 + ch + K256[i] + w[i] >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = a & b ^ a & c ^ b & c;
      const t2 = S0 + maj >>> 0;
      hh = g;
      g = f;
      f = e;
      e = d + t1 >>> 0;
      d = c;
      c = b;
      b = a;
      a = t1 + t2 >>> 0;
    }
    h[0] = h[0] + a >>> 0;
    h[1] = h[1] + b >>> 0;
    h[2] = h[2] + c >>> 0;
    h[3] = h[3] + d >>> 0;
    h[4] = h[4] + e >>> 0;
    h[5] = h[5] + f >>> 0;
    h[6] = h[6] + g >>> 0;
    h[7] = h[7] + hh >>> 0;
  }
  return Array.from(h).map((x) => x.toString(16).padStart(8, "0")).join("");
};
var HASH_ROUNDS = 1e3;
var hashPassword = (password, salt) => {
  let out = sha256Hex(`${salt}:${password}`);
  for (let i = 1; i < HASH_ROUNDS; i++) out = sha256Hex(`${salt}:${out}`);
  return out;
};
var normalizeUsername = (raw) => String(raw || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9._-]/g, "");
var verifyPassword = (user, password) => hashPassword(password, user.salt) === user.passwordHash;
var sanitizeUsers = (raw) => {
  if (!Array.isArray(raw)) return [];
  return raw.filter((u) => u && typeof u.username === "string" && u.passwordHash && u.salt).map((u) => ({
    username: normalizeUsername(u.username),
    fullName: String(u.fullName || u.username),
    role: ["ADMIN", "KE_TOAN", "CHAM_CONG", "TUY_CHINH"].includes(u.role) ? u.role : "TUY_CHINH",
    permissions: Array.isArray(u.permissions) ? u.permissions.filter((p) => ALL_PERMISSIONS.includes(p)) : [],
    active: u.active !== false,
    salt: String(u.salt),
    passwordHash: String(u.passwordHash),
    createdAt: String(u.createdAt || ""),
    updatedAt: String(u.updatedAt || ""),
    lastLoginAt: u.lastLoginAt ? String(u.lastLoginAt) : void 0
  }));
};
var sessionTokenFor = (user) => sha256Hex(`${user.username}|${user.passwordHash}|pncons-session`);

// src/utils/seasonalAttendanceHelper.ts
function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}
function updateWorkerMonthlyAttendance(worker, year, month, days, submittedBy = "WORKER") {
  const mStr = String(month).padStart(2, "0");
  const monthKey = `${year}-${mStr}`;
  const nowEpoch = Date.now();
  const nowIso = new Date(nowEpoch).toISOString();
  const cleanDays = {};
  let totalWorkDays = 0;
  let totalOtHours = 0;
  Object.entries(days || {}).forEach(([k, d]) => {
    const dayNum = Number(k);
    if (!d || isNaN(dayNum)) return;
    const isFakeDefault = Number(d.workUnits || 0) === 0 && Number(d.otHours || 0) === 0 && (!d.statusType || d.statusType === "OT_ONLY" || d.statusType === "ABSENT" && (d.note === "Ngh\u1EC9 ca" || d.note === "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" || d.note === "Ch\u01B0a ch\u1EA5m c\xF4ng"));
    if (isFakeDefault) return;
    const st = d.statusType;
    const rawUnits = Number(d.workUnits || 0);
    const rawOt = Number(d.otHours || 0);
    const normalizedStatus = st === "ABSENT" && rawOt > 0 ? "OT_ONLY" : st;
    const effectiveOt = normalizedStatus === "ABSENT" || normalizedStatus === "LEAVE" ? 0 : rawOt;
    const effectiveUnits = normalizedStatus === "LATE" ? rawUnits > 0 ? rawUnits : 1 : normalizedStatus === "ABSENT" || normalizedStatus === "LEAVE" || normalizedStatus === "OT_ONLY" ? 0 : rawUnits;
    cleanDays[dayNum] = {
      ...d,
      statusType: normalizedStatus,
      workUnits: effectiveUnits,
      otHours: effectiveOt,
      otMultiplier: 1.5,
      updatedAt: d.updatedAt || nowIso
    };
    totalWorkDays += effectiveUnits;
    totalOtHours += effectiveOt;
  });
  totalWorkDays = Math.round(totalWorkDays * 10) / 10;
  totalOtHours = Math.round(totalOtHours * 10) / 10;
  const isMonthParticipating = totalWorkDays > 0 || totalOtHours > 0;
  const record = {
    monthKey,
    month,
    year,
    totalWorkDays,
    totalOtHours,
    days: cleanDays,
    lastSubmittedAt: nowIso,
    submittedBy
  };
  const monthlyAttendance = {
    ...worker.monthlyAttendance || {},
    [monthKey]: record
  };
  const allPeriods = [
    ...getPayrollPeriods(year, month, "1_WEEK"),
    ...getPayrollPeriods(year, month, "2_WEEKS"),
    ...getPayrollPeriods(year, month, "1_MONTH")
  ];
  const periodRecords = { ...worker.periodRecords || {} };
  allPeriods.forEach((period) => {
    let pWorkDays = 0;
    let pOtHours = 0;
    const timesheet = period.dates.map((dateStr) => {
      const { dayOfWeek, dayName, isSunday } = getDayOfWeekInfo(dateStr, year, month);
      const d = getMonthlyDayDetailForDate(monthlyAttendance, dateStr, year, month, false);
      const st = d?.statusType;
      const workUnits = d && st !== "ABSENT" && st !== "LEAVE" && st !== "OT_ONLY" ? st === "LATE" ? Number(d.workUnits || 0) > 0 ? Number(d.workUnits) : 1 : Number(d.workUnits || 0) : 0;
      const otHours = d && st !== "LEAVE" ? Number(d.otHours || 0) : 0;
      pWorkDays += workUnits;
      pOtHours += otHours;
      const shiftType = d?.shiftType || "DAY";
      const note = d?.note || (workUnits > 0 ? isSunday ? "L\xE0m ca Ch\u1EE7 Nh\u1EADt" : "Thi c\xF4ng t\u1EA1i c\xF4ng tr\u01B0\u1EDDng" : otHours > 0 ? isSunday ? "T\u0103ng ca Ch\u1EE7 Nh\u1EADt" : "T\u0103ng ca ngo\xE0i gi\u1EDD" : isSunday ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ngh\u1EC9 ca");
      return {
        dayOfWeek,
        dayName,
        dateLabel: dateStr,
        workUnits,
        otHours,
        shiftType,
        note
      };
    });
    const roundedPeriodDays = Math.round(pWorkDays * 10) / 10;
    const roundedPeriodOt = Math.round(pOtHours * 10) / 10;
    const isPeriodRecorded = roundedPeriodDays > 0 || roundedPeriodOt > 0;
    const periodDailyRate = getUnifiedWorkerDailyRate(worker);
    const salaryByDays = isPeriodRecorded ? Math.round(periodDailyRate * roundedPeriodDays) : 0;
    const hourlyRate = periodDailyRate / 8;
    const overtimePay = isPeriodRecorded ? Math.round(hourlyRate * roundedPeriodOt * 1.5) : 0;
    const mealAllowance = isPeriodRecorded ? Math.max(0, worker.mealAllowance || 0) : 0;
    const travelSafetyAllowance = isPeriodRecorded ? Math.max(0, worker.travelSafetyAllowance || 0) : 0;
    const otherBonus = isPeriodRecorded ? Math.max(0, worker.otherBonus || 0) : 0;
    const totalIncome = isPeriodRecorded ? salaryByDays + overtimePay + mealAllowance + travelSafetyAllowance + otherBonus : 0;
    let personalIncomeTax = 0;
    if (isPeriodRecorded && !worker.hasTaxCommitment && totalIncome >= 2e6) {
      personalIncomeTax = Math.round(totalIncome * 0.1);
    }
    const advancePayment = Math.max(0, worker.advancePayment || 0);
    const totalDeductions = personalIncomeTax + advancePayment;
    const netSalary = isPeriodRecorded ? Math.max(0, totalIncome - totalDeductions) : 0;
    const pRec = {
      periodKey: period.periodKey,
      periodLabel: period.label,
      cycleType: period.cycleType,
      isRecorded: isPeriodRecorded,
      dailyRate: periodDailyRate,
      actualWorkDays: roundedPeriodDays,
      salaryByDays,
      overtimeHours: roundedPeriodOt,
      overtimePay,
      mealAllowance,
      travelSafetyAllowance,
      otherBonus,
      totalIncome,
      hasTaxCommitment: worker.hasTaxCommitment,
      personalIncomeTax,
      advancePayment,
      totalDeductions,
      netSalary,
      weeklyTimesheet: timesheet,
      notes: worker.notes,
      updatedAt: nowEpoch
    };
    periodRecords[period.periodKey] = pRec;
  });
  const unifiedDailyRate = getUnifiedWorkerDailyRate(worker);
  const baseRecomputed = recomputeSeasonalWorkerPayroll({
    ...worker,
    dailyRate: unifiedDailyRate,
    actualWorkDays: totalWorkDays,
    overtimeHours: totalOtHours,
    selectedForAttendance: isMonthParticipating,
    monthlyAttendance,
    periodRecords,
    attendanceMonth: month,
    attendanceYear: year
  });
  let updatedWorker = baseRecomputed;
  if (updatedWorker.weeklyTimesheet && updatedWorker.weeklyTimesheet.length > 0) {
    const updatedTimesheet = updatedWorker.weeklyTimesheet.map((dayItem) => {
      if (dayItem.dateLabel) {
        const d = getMonthlyDayDetailForDate(monthlyAttendance, dayItem.dateLabel, year, month, false);
        if (d) {
          const st = d.statusType;
          return {
            ...dayItem,
            workUnits: st !== "ABSENT" && st !== "LEAVE" && st !== "OT_ONLY" ? st === "LATE" ? Number(d.workUnits || 0) > 0 ? Number(d.workUnits) : 1 : Number(d.workUnits || 0) : 0,
            otHours: st !== "LEAVE" ? Number(d.otHours || 0) : 0,
            note: d.note,
            shiftType: d.shiftType
          };
        } else {
          return {
            ...dayItem,
            workUnits: 0,
            otHours: 0,
            note: dayItem.dayOfWeek === "CN" ? "Ngh\u1EC9 Ch\u1EE7 Nh\u1EADt" : "Ngh\u1EC9 ca",
            shiftType: "DAY"
          };
        }
      }
      return dayItem;
    });
    updatedWorker.weeklyTimesheet = updatedTimesheet;
  }
  return updatedWorker;
}
var OFFICIAL_APP_URL = "https://pnco-management-ncep.vercel.app";
var envAppUrl = define_import_meta_env_default?.VITE_APP_URL || "";
var isRunAppUrl = (u) => /\.run\.app/i.test(u || "");
var SHARED_PUBLIC_APP_URL = envAppUrl && envAppUrl.startsWith("http") && !isRunAppUrl(envAppUrl) ? envAppUrl.replace(/\/$/, "") : OFFICIAL_APP_URL;

// server/chamCong.ts
var TABLE = { P: "employees", S: "seasonal_workers" };
var LINK_VERSIONS_ROW = "worker_link_versions";
var ok = (body) => ({ status: 200, body: { ok: true, ...body } });
var fail = (status2, code, loi) => ({ status: status2, body: { ok: false, code, loi } });
var serverEnv = () => ({
  url: (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim().replace(/\/+$/, ""),
  key: (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim()
});
var isSecretKey = (key) => {
  if (key.startsWith("sb_secret_")) return true;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role === "service_role";
  } catch {
    return false;
  }
};
var admin = null;
var adminKey = "";
var connect = () => {
  const { url, key } = serverEnv();
  if (!url.startsWith("https://") || !isSecretKey(key)) return null;
  if (!admin || adminKey !== `${url}|${key}`) {
    admin = createClient2(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { "x-pncons-client": PNCONS_CLIENT_VERSION } }
    });
    adminKey = `${url}|${key}`;
    setSupabaseConfig(url, key);
  }
  return admin;
};
var sign = (text) => createHmac("sha256", createHmac("sha256", serverEnv().key).update("pncons-link-v1").digest()).update(text).digest("base64url").slice(0, 32);
var sameText = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
var personKey = (p) => `${p.type}|${p.id}`;
var makeToken = (p, version) => {
  const payload = Buffer.from(JSON.stringify([p.type, p.id, p.code, version])).toString("base64url");
  return `${payload}.${sign(payload)}`;
};
var readToken3 = (token2) => {
  const [payload, signature, extra] = String(token2 || "").split(".");
  if (!payload || !signature || extra !== void 0 || !sameText(signature, sign(payload))) return null;
  try {
    const [type, id, code, version] = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (type !== "P" && type !== "S" || !id) return null;
    return { type, id: String(id), code: String(code), version: Number(version) };
  } catch {
    return null;
  }
};
var loadLinkVersions = async (db) => {
  const { data, error } = await db.from("company_config").select("config_json").eq("id", LINK_VERSIONS_ROW).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.config_json?.versions || {};
};
var LINK_INVALID = "Link ch\u1EA5m c\xF4ng n\xE0y kh\xF4ng c\xF2n d\xF9ng \u0111\u01B0\u1EE3c. H\xE3y xin Qu\u1EA3n l\xFD g\u1EEDi link m\u1EDBi.";
var identify = async (db, token2) => {
  const claimed = readToken3(token2);
  if (!claimed) return fail(401, "LINK_SAI", LINK_INVALID);
  const [versions, row] = await Promise.all([
    loadLinkVersions(db),
    db.from(TABLE[claimed.type]).select("id, code").eq("id", claimed.id).maybeSingle()
  ]);
  if (row.error) throw new Error(row.error.message);
  if (!row.data) {
    return fail(403, claimed.type === "P" ? EMPLOYEE_NOT_ON_CLOUD : SEASONAL_WORKER_NOT_ON_CLOUD, "B\u1EA1n kh\xF4ng c\xF2n trong danh s\xE1ch nh\xE2n s\u1EF1.");
  }
  if (claimed.version !== Number(versions[personKey(claimed)] || 0)) return fail(401, "LINK_SAI", LINK_INVALID);
  return { type: claimed.type, id: claimed.id, code: String(row.data.code || claimed.code) };
};
var MAX_WRONG = 10;
var WRONG_WINDOW_MS = 10 * 60 * 1e3;
var wrongTries = /* @__PURE__ */ new Map();
var isBlocked = (key) => {
  const t = wrongTries.get(key);
  return Boolean(t && t.until > Date.now() && t.count >= MAX_WRONG);
};
var noteWrong = (key) => {
  const t = wrongTries.get(key);
  wrongTries.set(key, { count: t && t.until > Date.now() ? t.count + 1 : 1, until: Date.now() + WRONG_WINDOW_MS });
};
var TOO_MANY = "Nh\u1EADp sai qu\xE1 nhi\u1EC1u l\u1EA7n. H\xE3y \u0111\u1EE3i 10 ph\xFAt r\u1ED3i th\u1EED l\u1EA1i.";
var confirmIdentity = async (db, b) => {
  const code = String(b?.code || "").trim();
  const digits = String(b?.cccd || "").replace(/\D/g, "");
  if (!code || digits.length !== 6) return fail(400, "SAI_DU_LIEU", "H\xE3y nh\u1EADp \u0111\u1EE7 6 s\u1ED1 cu\u1ED1i CCCD.");
  const key = `cccd|${code.toUpperCase()}`;
  if (isBlocked(key)) return fail(429, "THU_QUA_NHIEU", TOO_MANY);
  const [perm, sea, versions] = await Promise.all([
    db.from("employees").select("id, code, id_card, data:employee_data->>idCard").eq("code", code).limit(1),
    db.from("seasonal_workers").select("id, code, id_card, data:worker_data->>idCard").eq("code", code).limit(1),
    loadLinkVersions(db)
  ]);
  if (perm.error || sea.error) throw new Error((perm.error || sea.error).message);
  const row = perm.data?.[0] || sea.data?.[0];
  const wrong = () => {
    noteWrong(key);
    return fail(401, "SAI_CCCD", "M\xE3 nh\xE2n vi\xEAn ho\u1EB7c s\u1ED1 CCCD kh\xF4ng \u0111\xFAng. H\xE3y ki\u1EC3m tra l\u1EA1i, n\u1EBFu v\u1EABn kh\xF4ng \u0111\u01B0\u1EE3c th\xEC b\xE1o Qu\u1EA3n l\xFD.");
  };
  if (!row) return wrong();
  const person = { type: perm.data?.[0] ? "P" : "S", id: String(row.id), code: String(row.code) };
  const numbers = [row.data, row.id_card].map((v) => String(v || "").replace(/\D/g, "")).filter((v) => v.length >= 9);
  if (numbers.length === 0) return fail(409, "CHUA_CO_CCCD", "H\u1ED3 s\u01A1 c\u1EE7a b\u1EA1n ch\u01B0a c\xF3 s\u1ED1 CCCD. H\xE3y b\xE1o Qu\u1EA3n l\xFD b\u1ED5 sung r\u1ED3i th\u1EED l\u1EA1i.");
  if (!sameText(numbers[0].slice(-6), digits)) return wrong();
  wrongTries.delete(key);
  return ok({ token: makeToken(person, Number(versions[personKey(person)] || 0)) });
};
var isResult = (x) => "status" in x;
var loadPerson = async (p, periodCode) => {
  const list = p.type === "P" ? await loadEmployeesFromSupabase(periodCode, void 0, p.code) : await loadSeasonalWorkersFromSupabase(periodCode, void 0, p.code);
  return list?.find((x) => String(x.id) === p.id) || null;
};
var lastFour = (value) => {
  const s2 = String(value || "").trim();
  return s2.length > 4 ? `\u2022\u2022\u2022\u2022 ${s2.slice(-4)}` : s2;
};
var DAY_FIELDS = ["day", "dateStr", "workUnits", "statusType", "otHours", "otMultiplier", "location", "note", "shiftType", "updatedAt"];
var publicMonths = (months) => Object.fromEntries(
  Object.entries(months || {}).filter(([, rec]) => rec).map(([key, rec]) => [
    key,
    {
      monthKey: rec.monthKey || key,
      month: rec.month,
      year: rec.year,
      totalWorkDays: rec.totalWorkDays,
      totalOtHours: rec.totalOtHours,
      lastSubmittedAt: rec.lastSubmittedAt,
      submittedBy: rec.submittedBy,
      days: Object.fromEntries(
        Object.entries(rec.days || {}).filter(([, d]) => d).map(([n, d]) => [n, Object.fromEntries(DAY_FIELDS.filter((f) => d[f] !== void 0).map((f) => [f, d[f]]))])
      )
    }
  ])
);
var publicWorker = (p, person) => {
  const common = {
    id: p.type === "P" ? p.code : p.id,
    code: p.code,
    fullName: person.fullName,
    phone: person.phone || "",
    idCard: lastFour(person.idCard),
    bankAccount: lastFour(person.bankAccount),
    bankName: person.bankName || "",
    joinDate: person.joinDate || "",
    isPermanent: p.type === "P",
    monthlyAttendance: publicMonths(person.monthlyAttendance)
  };
  if (p.type === "P") {
    const e = person;
    return {
      ...common,
      trade: e.title || "Nh\xE2n vi\xEAn ch\xEDnh th\u1EE9c",
      skillLevel: e.department || "Ch\xEDnh th\u1EE9c",
      project: e.department || "V\u0103n ph\xF2ng / D\u1EF1 \xE1n",
      teamName: e.department || "Ph\xF2ng ban"
    };
  }
  const w = person;
  return {
    ...common,
    trade: w.trade || "",
    skillLevel: w.skillLevel || "",
    project: w.project || "",
    teamName: w.teamName || "",
    payrollCycleType: w.payrollCycleType
  };
};
var parseMonth = (b) => {
  const year = Number(b?.year);
  const month = Number(b?.month);
  return Number.isInteger(year) && Number.isInteger(month) && year >= 2024 && year <= 2100 && month >= 1 && month <= 12 ? { year, month } : null;
};
var periodOf = ({ year, month }) => `${String(month).padStart(2, "0")}/${year}`;
var loadLockedDates = async (code) => {
  const res = await loadPeriodLocks();
  if (!res.success && !res.missingTable) throw new Error(res.error || "Kh\xF4ng \u0111\u1ECDc \u0111\u01B0\u1EE3c k\u1EF3 \u0111\xE3 ch\u1ED1t.");
  return [
    ...new Set(
      res.locks.filter((l) => (l.worker_codes || []).some((c) => String(c).trim() === code)).flatMap((l) => (l.dates || []).map((d) => String(d).slice(0, 10)))
    )
  ];
};
var workerLoad = async (p, b) => {
  const period = parseMonth(b);
  if (!period) return fail(400, "SAI_DU_LIEU", "Th\xE1ng kh\xF4ng h\u1EE3p l\u1EC7.");
  const [person, projects, config, lockedDates] = await Promise.all([
    loadPerson(p, periodOf(period)),
    loadProjectsFromSupabase(),
    loadCompanyConfigFromSupabase(),
    loadLockedDates(p.code)
  ]);
  if (!person) return fail(503, "THU_LAI", "Ch\u01B0a t\u1EA3i \u0111\u01B0\u1EE3c h\u1ED3 s\u01A1, h\xE3y th\u1EED l\u1EA1i.");
  return ok({
    worker: publicWorker(p, person),
    lockedDates,
    // Tên cũ của dự án nằm trong mô tả; các phần khác của dự án (giá trị hợp đồng, ngân sách…) không gửi
    projects: (projects || []).map((x) => ({
      id: x.id,
      code: x.code,
      name: x.name,
      status: x.status,
      description: (x.description || "").split("\n").filter((l) => l.trim().startsWith("T\xEAn c\u0169:")).join("\n")
    })),
    company: config ? { name: config.name, address: config.address, taxCode: config.taxCode, phone: config.phone } : null
  });
};
var STATUS_UNITS = { FULL: 1, LATE: 1, HALF: 0.5, OT_ONLY: 0, ABSENT: 0, LEAVE: 0 };
var timeOf = (v) => {
  const t = new Date(String(v || "")).getTime();
  return Number.isFinite(t) ? t : 0;
};
var cleanDay = (d, day, year, month, now) => {
  if (!d || typeof d !== "object" || !(d.statusType in STATUS_UNITS)) return null;
  const location = String(d.location || "").slice(0, 200);
  const noWork = d.statusType === "ABSENT" || d.statusType === "LEAVE";
  const otHours = noWork ? 0 : Math.min(24, Math.max(0, Number(d.otHours) || 0));
  return {
    day,
    dateStr: `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`,
    workUnits: STATUS_UNITS[d.statusType],
    statusType: d.statusType,
    location,
    otHours,
    otMultiplier: 1.5,
    shiftType: "DAY",
    note: location ? d.statusType === "OT_ONLY" ? `T\u0103ng ca t\u1EA1i ${location}` : `Thi c\xF4ng t\u1EA1i ${location}` : "",
    // Đồng hồ điện thoại chạy nhanh không được làm ngày này "mới hơn" mọi lần sửa sau của Quản lý
    updatedAt: new Date(Math.min(now, timeOf(d.updatedAt) || now)).toISOString()
  };
};
var sameMark = (a, b) => a.statusType === b.statusType && Number(a.otHours || 0) === b.otHours && String(a.location || "") === b.location;
var workerSave = async (db, p, b) => {
  const period = parseMonth(b);
  if (!period || !b?.days || typeof b.days !== "object") return fail(400, "SAI_DU_LIEU", "D\u1EEF li\u1EC7u ch\u1EA5m c\xF4ng kh\xF4ng h\u1EE3p l\u1EC7.");
  const { year, month } = period;
  const periodCode = periodOf(period);
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const [person, config, lockedDates] = await Promise.all([
    loadPerson(p, periodCode),
    loadCompanyConfigFromSupabase(),
    loadLockedDates(p.code)
  ]);
  if (!person) return fail(503, "THU_LAI", "Ch\u01B0a t\u1EA3i \u0111\u01B0\u1EE3c h\u1ED3 s\u01A1 n\xEAn ch\u01B0a l\u01B0u, h\xE3y b\u1EA5m L\u01B0u Data l\u1EA1i.");
  const locked2 = new Set(lockedDates);
  const isOpenDay = (day) => Number.isInteger(day) && day >= 1 && day <= getDaysInMonth(year, month) && !locked2.has(`${monthKey}-${String(day).padStart(2, "0")}`);
  const now = Date.now();
  const days = { ...person.monthlyAttendance?.[monthKey]?.days || {} };
  for (const [key, raw] of Object.entries(b.days)) {
    const day = Number(key);
    if (!isOpenDay(day)) continue;
    const clean = cleanDay(raw, day, year, month, now);
    if (!clean) continue;
    if (days[day] && (sameMark(days[day], clean) || timeOf(raw.updatedAt) <= timeOf(days[day].updatedAt))) continue;
    days[day] = clean;
  }
  const deletedDays = (Array.isArray(b.deletedDays) ? b.deletedDays : []).map(Number).filter(isOpenDay);
  deletedDays.forEach((day) => delete days[day]);
  const withDeletedFlag = (rec) => deletedDays.length > 0 ? { ...rec, __deletedDays: deletedDays } : rec;
  let res;
  if (p.type === "P") {
    const e = person;
    const rec = updateWorkerMonthlyAttendance({ monthlyAttendance: {} }, year, month, days, "WORKER").monthlyAttendance[monthKey];
    res = await syncSingleEmployeeToSupabase(
      syncEmployeeForMonth(
        { ...e, monthlyAttendance: { ...e.monthlyAttendance || {}, [monthKey]: withDeletedFlag(rec) }, updatedAt: now },
        month,
        year,
        config?.standardWorkDays || 26
      ),
      periodCode
    );
  } else {
    const w = updateWorkerMonthlyAttendance(person, year, month, days, "WORKER");
    res = await syncSingleSeasonalWorkerToSupabase(
      {
        ...w,
        selectedForAttendance: Object.keys(days).length > 0 || Boolean(w.selectedForAttendance),
        updatedAt: now,
        monthlyAttendance: { ...w.monthlyAttendance, [monthKey]: withDeletedFlag(w.monthlyAttendance[monthKey]) }
      },
      periodCode
    );
  }
  if (!res.success) return fail(200, res.error || "LOI_LUU", res.message || "Ch\u01B0a l\u01B0u \u0111\u01B0\u1EE3c, h\xE3y b\u1EA5m L\u01B0u Data l\u1EA1i.");
  await db.from("company_config").update({ updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", "default");
  return ok({});
};
var loadAccounts = async (db) => {
  const { data, error } = await db.from("company_config").select("config_json").eq("id", "app_users").maybeSingle();
  if (error) throw new Error(error.message);
  return sanitizeUsers(data?.config_json?.users);
};
var login = async (db, b) => {
  const username = normalizeUsername(String(b?.username || ""));
  const key = `login|${username}`;
  if (isBlocked(key)) return fail(429, "THU_QUA_NHIEU", TOO_MANY);
  const users = await loadAccounts(db);
  if (users.length === 0) return fail(409, "CHUA_CO_TAI_KHOAN", "Ch\u01B0a c\xF3 t\xE0i kho\u1EA3n n\xE0o.");
  const user = users.find((u) => u.username === username);
  if (!user || !verifyPassword(user, String(b?.password || ""))) {
    noteWrong(key);
    return fail(401, "SAI_MAT_KHAU", "Sai t\xEAn \u0111\u0103ng nh\u1EADp ho\u1EB7c m\u1EADt kh\u1EA9u.");
  }
  if (!user.active) return fail(403, "TAI_KHOAN_KHOA", "T\xE0i kho\u1EA3n n\xE0y \u0111\xE3 b\u1ECB kh\xF3a. Vui l\xF2ng li\xEAn h\u1EC7 qu\u1EA3n tr\u1ECB.");
  wrongTries.delete(key);
  return ok({ session: { username: user.username, token: sessionTokenFor(user) } });
};
var checkManager = async (db, session) => {
  const users = await loadAccounts(db);
  const user = users.find((u) => u.username === String(session?.username || ""));
  return user && user.active && sameText(String(session?.token || ""), sessionTokenFor(user)) ? user : null;
};
var knownLocked = false;
var isLocked = async (db) => {
  if (knownLocked) return true;
  const { error } = await db.rpc("pncons_la_quan_ly");
  if (error && error.code !== "PGRST202" && error.code !== "42883") throw new Error(error.message);
  knownLocked = !error;
  return knownLocked;
};
var status = async (db) => {
  if (!db) return ok({ ready: false, locked: false });
  try {
    const [users, locked2] = await Promise.all([loadAccounts(db), isLocked(db)]);
    return ok({ ready: users.length > 0, locked: locked2 });
  } catch (e) {
    console.error("[cham-cong] status", e?.message || e);
    return fail(500, "LOI_MAY_CHU", "M\xE1y ch\u1EE7 \u0111ang b\u1EADn, h\xE3y th\u1EED l\u1EA1i sau \xEDt ph\xFAt.");
  }
};
var provedUsers = /* @__PURE__ */ new Set();
var managerSession = async (db, user) => {
  const locked2 = await isLocked(db);
  const proved = provedUsers.has(user.username);
  if (!locked2 && proved) return fail(200, "CHUA_KHOA", "D\u1EEF li\u1EC7u ch\u01B0a kh\xF3a.");
  const email = `${user.username}@quanly.pncons.invalid`;
  const marks = { pncons_role: "quanly", pncons_user: user.username };
  let link = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error || link.data.user?.app_metadata?.pncons_role !== "quanly") {
    const id = link.data?.user?.id;
    const saved = id ? await db.auth.admin.updateUserById(id, { app_metadata: marks }) : await db.auth.admin.createUser({ email, email_confirm: true, app_metadata: marks });
    if (saved.error) throw new Error(`Supabase Auth: ${saved.error.message}`);
    link = await db.auth.admin.generateLink({ type: "magiclink", email });
    if (link.error) throw new Error(`Supabase Auth: ${link.error.message}`);
  }
  const { url, key } = serverEnv();
  const oneTime = createClient2(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await oneTime.auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
  if (error || !data.session) throw new Error(`Supabase Auth: ${error?.message || "kh\xF4ng c\u1EA5p \u0111\u01B0\u1EE3c phi\xEAn"}`);
  provedUsers.add(user.username);
  if (!locked2) return fail(200, "CHUA_KHOA", "D\u1EEF li\u1EC7u ch\u01B0a kh\xF3a.");
  return ok({ accessToken: data.session.access_token, expiresAt: (data.session.expires_at || 0) * 1e3 });
};
var makeLinks = async (db, b) => {
  const codes = [...new Set((Array.isArray(b?.codes) ? b.codes : []).map((c) => String(c || "").trim()).filter(Boolean))].slice(0, 2e3);
  if (codes.length === 0) return fail(400, "SAI_DU_LIEU", "Ch\u01B0a ch\u1ECDn nh\xE2n vi\xEAn.");
  const people = /* @__PURE__ */ new Map();
  for (const type of ["P", "S"]) {
    for (let i = 0; i < codes.length; i += 100) {
      const { data, error } = await db.from(TABLE[type]).select("id, code").in("code", codes.slice(i, i + 100));
      if (error) throw new Error(error.message);
      for (const r of data || []) if (!people.has(String(r.code))) people.set(String(r.code), { type, id: String(r.id), code: String(r.code) });
    }
  }
  const versions = await loadLinkVersions(db);
  if (b?.reset === true) {
    for (const p of people.values()) versions[personKey(p)] = Number(versions[personKey(p)] || 0) + 1;
    const { error } = await db.from("company_config").upsert({ id: LINK_VERSIONS_ROW, name: "__LINK_CHAM_CONG__", config_json: { versions }, updated_at: (/* @__PURE__ */ new Date()).toISOString() }, { onConflict: "id" });
    if (error) throw new Error(error.message);
  }
  return ok({ tokens: Object.fromEntries([...people].map(([code, p]) => [code, makeToken(p, Number(versions[personKey(p)] || 0))])) });
};
async function chamCong(method, body) {
  const db = connect();
  if (method === "GET") return await status(db);
  if (method !== "POST") return fail(405, "SAI_DU_LIEU", "Method not allowed");
  if (!db) return fail(503, "CHUA_CAI", "M\xE1y ch\u1EE7 ch\u01B0a c\xE0i kh\xF3a SUPABASE_SECRET_KEY.");
  try {
    switch (body?.action) {
      case "xem":
      case "luu":
      case "an-toan": {
        const person = await identify(db, body.token);
        if (isResult(person)) return person;
        if (body.action === "xem") return await workerLoad(person, body);
        if (body.action === "luu") return await workerSave(db, person, body);
        return ok({ result: await loadSafetyDocs(person.type === "P" ? "PERMANENT" : "SEASONAL", person.code) });
      }
      case "xac-nhan":
        return await confirmIdentity(db, body);
      case "dang-nhap":
        return await login(db, body);
      case "phien":
      case "tao-link": {
        const user = await checkManager(db, body.session);
        if (!user) return fail(401, "HET_PHIEN", "Phi\xEAn \u0111\u0103ng nh\u1EADp \u0111\xE3 h\u1EBFt hi\u1EC7u l\u1EF1c, h\xE3y \u0111\u0103ng nh\u1EADp l\u1EA1i.");
        return body.action === "phien" ? await managerSession(db, user) : await makeLinks(db, body);
      }
      default:
        return fail(400, "SAI_DU_LIEU", "Y\xEAu c\u1EA7u kh\xF4ng h\u1EE3p l\u1EC7.");
    }
  } catch (e) {
    console.error("[cham-cong]", body?.action, e?.message || e);
    return fail(500, "LOI_MAY_CHU", "M\xE1y ch\u1EE7 \u0111ang b\u1EADn, h\xE3y th\u1EED l\u1EA1i sau \xEDt ph\xFAt.");
  }
}
async function handler(req, res) {
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const r = await chamCong(req.method, body || {});
  res.setHeader("Cache-Control", "no-store");
  return res.status(r.status).json(r.body);
}
export {
  chamCong,
  handler as default
};
