import { DailyAttendanceDetail, PayrollPeriodOption, Project, SeasonalWorker } from '../types';
import { getMonthlyDayDetailForDate } from '../data/mockSeasonalWorkers';

/**
 * Tìm ĐÚNG MỘT dự án trong Bản Dự Án theo tên đã ghi.
 * Ưu tiên trùng khớp hoàn toàn, sau đó mới tới khớp gần đúng (mã dự án / 15 ký tự đầu) để một khoản chi
 * không bị cộng vào hai dự án có tên bắt đầu giống nhau.
 */
export function findProjectByName(
  rawName: string | undefined,
  projects: Project[]
): Project | undefined {
  const name = (rawName || '').trim().toLowerCase();
  if (!name) return undefined;
  const norm = (s?: string) => (s || '').trim().toLowerCase();
  return (
    projects.find((p) => norm(p.name) === name) ||
    projects.find((p) => norm(p.code) !== '' && name.includes(norm(p.code))) ||
    projects.find((p) => {
      const pn = norm(p.name);
      return pn !== '' && (name.includes(pn.substring(0, 15)) || pn.includes(name.substring(0, 15)));
    })
  );
}

/**
 * Số ngắn của dự án để hiện trong ô chấm công: phần số ở cuối mã dự án (DA-PN01 -> 01).
 * Mã không có số ở cuối, hoặc hai dự án trùng số, thì dùng cả phần cuối của mã (DA-PN01 -> PN01) để không nhầm.
 */
export function getProjectShortCode(project: Project | undefined, projects: Project[]): string {
  const code = (project?.code || '').trim();
  if (!project || !code) return '';
  const digitsOf = (c?: string) => (c || '').trim().match(/\d+$/)?.[0] || '';
  const digits = digitsOf(code);
  const isUnique = !projects.some((p) => p.id !== project.id && digitsOf(p.code) === digits);
  return digits && isUnique ? digits : code.split('-').pop() || code;
}

/** Tên dự án kèm số ngắn ở đầu, dùng trong các ô chọn dự án (vd: "01 - Coherent Vsip 3"). */
export function getProjectOptionLabel(name: string, projects: Project[]): string {
  const project = projects.find((p) => (p.name || '').trim() === name.trim());
  const shortCode = getProjectShortCode(project, projects);
  return shortCode ? `${shortCode} - ${name}` : name;
}

/** Công & giờ tăng ca của một thợ tại một dự án (project = tên dự án). */
export interface ProjectShare {
  project: string;
  workDays: number;
  otHours: number;
}

/**
 * Gom công & giờ tăng ca theo dự án đã ghi ở từng ngày (location).
 * Ngày chưa ghi dự án, hoặc ghi tên không có trong Bản Dự Án, tính cho dự án trong hồ sơ thợ.
 * Cách đếm công / giờ tăng ca giống hệt Bản Lương (getWorkerForPeriod).
 */
export function getProjectShares(
  days: Array<DailyAttendanceDetail | undefined>,
  homeProject: string,
  projects: Project[]
): ProjectShare[] {
  const home = findProjectByName(homeProject, projects)?.name || homeProject || '';
  const byProject = new Map<string, ProjectShare>();
  days.forEach((d) => {
    if (!d) return;
    const st = d.statusType;
    const units = Number(d.workUnits || 0);
    const workDays =
      st === 'ABSENT' || st === 'LEAVE' || st === 'OT_ONLY' ? 0 : st === 'LATE' && units <= 0 ? 1 : units;
    const otHours = st === 'LEAVE' ? 0 : Number(d.otHours || 0);
    if (workDays <= 0 && otHours <= 0) return;
    const project = findProjectByName(d.location, projects)?.name || home;
    const share = byProject.get(project) || { project, workDays: 0, otHours: 0 };
    share.workDays += workDays;
    share.otHours += otHours;
    byProject.set(project, share);
  });
  return byProject.size > 0 ? Array.from(byProject.values()) : [{ project: home, workDays: 0, otHours: 0 }];
}

export function getProjectSharesForPeriod(
  worker: SeasonalWorker,
  period: PayrollPeriodOption,
  projects: Project[]
): ProjectShare[] {
  const [y, m] = period.periodKey.split('_')[0].split('-').map(Number);
  return getProjectShares(
    period.dates.map((date) =>
      getMonthlyDayDetailForDate(worker.monthlyAttendance, date, period.year || y, period.month || m)
    ),
    worker.project,
    projects
  );
}

export function getProjectSharesForMonth(
  worker: SeasonalWorker,
  month: number,
  year: number,
  projects: Project[]
): ProjectShare[] {
  const days = worker.monthlyAttendance?.[`${year}-${String(month).padStart(2, '0')}`]?.days || {};
  return getProjectShares(Object.values(days), worker.project, projects);
}

/** Chia số tiền theo tỷ trọng; phần lẻ dồn vào mục cuối có tỷ trọng để tổng luôn đúng từng đồng. */
export function allocateAmount(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const result = weights.map((w) => Math.round((total * w) / sum));
  const last = weights.reduce((found, w, i) => (w > 0 ? i : found), 0);
  result[last] += total - result.reduce((s, v) => s + v, 0);
  return result;
}

export interface LaborAmounts {
  workDays: number;
  otHours: number;
  salaryByDays: number;
  overtimePay: number;
  allowancesAndBonus: number;
  totalIncome: number;
  deductions: number;
  netSalary: number;
}

/**
 * Chia một khoản lương thành từng dự án: lương ngày theo số công, tiền tăng ca theo giờ tăng ca,
 * phụ cấp & thưởng theo số công (không có công thì theo giờ tăng ca), khấu trừ theo thu nhập.
 * Tổng các dự án luôn bằng đúng khoản lương ban đầu.
 */
export function splitLaborByProject<T extends LaborAmounts & { project: string }>(
  item: T,
  shares: ProjectShare[]
): T[] {
  if (shares.length <= 1) return [{ ...item, project: shares[0]?.project ?? item.project }];
  const dayWeights = shares.map((s) => s.workDays);
  const otWeights = shares.map((s) => s.otHours);
  const mainWeights = dayWeights.some((w) => w > 0) ? dayWeights : otWeights;
  const salary = allocateAmount(item.salaryByDays, mainWeights);
  const overtime = allocateAmount(item.overtimePay, otWeights.some((w) => w > 0) ? otWeights : mainWeights);
  const allowances = allocateAmount(item.allowancesAndBonus, mainWeights);
  const incomeWeights = shares.map((_, i) => salary[i] + overtime[i] + allowances[i]);
  const income = allocateAmount(item.totalIncome, incomeWeights);
  const deductions = allocateAmount(item.deductions, incomeWeights);
  const net = allocateAmount(item.netSalary, incomeWeights);
  return shares.map((s, i) => ({
    ...item,
    project: s.project,
    workDays: s.workDays,
    otHours: s.otHours,
    salaryByDays: salary[i],
    overtimePay: overtime[i],
    allowancesAndBonus: allowances[i],
    totalIncome: income[i],
    deductions: deductions[i],
    netSalary: net[i],
  }));
}
