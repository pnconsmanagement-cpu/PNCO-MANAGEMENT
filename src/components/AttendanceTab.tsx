import { AutoSaveBadge } from './AutoSaveBadge';
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import DebouncedSearchInput from './DebouncedSearchInput';
import { getYearOptions } from '../utils/payrollCalculator';
import { loadXLSX } from '../utils/lazyLibs';
import {
  CompanyConfig,
  Employee,
  SeasonalWorker,
  TeamWorker,
  Project,
  MonthlyAttendanceRecord,
  DailyAttendanceDetail,
} from '../types';
import {
  recomputeEmployeePayroll,
  syncEmployeeForMonth,
  getRealCurrentDateInfo,
} from '../utils/payrollCalculator';
import {
  recomputeSeasonalWorkerPayroll,
  syncSeasonalWorkerForMonth,
  getDayOfWeekInfo,
} from '../data/mockSeasonalWorkers';
import { formatNumberOnly } from '../utils/numberToVietnameseWords';
import {
  Calendar,
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  Smartphone,
  QrCode,
  CheckCircle2,
  RotateCcw,
  Zap,
  Clock,
  Search,
  Cloud,
  Save,
} from 'lucide-react';
import { MobileAttendanceShareModal } from './MobileAttendanceShareModal';
import { isSupabaseConfigured } from '../services/supabaseService';
import { updateWorkerMonthlyAttendance } from '../utils/seasonalAttendanceHelper';
import {
  findProjectByName,
  getDayProject,
  getProjectOptionLabel,
  getProjectShortCode,
  getUnrecordedDayProject,
} from '../utils/projectCost';
import { getSeasonalTeamNames } from '../utils/seasonalTeams';
import { searchIncludes } from '../utils/searchText';
import { isDayLockedFor, usePeriodLocks } from '../utils/periodLocks';

interface AttendanceTabProps {
  employees: Employee[];
  seasonalWorkers?: SeasonalWorker[];
  teamWorkers?: TeamWorker[];
  projects?: Project[]; // Danh sách Dự Án để chọn dự án cho từng ngày công thời vụ
  config: CompanyConfig;
  onChangeMonthYear: (month: number, year: number) => void;
  onBatchUpdate: (updated: Employee[]) => void;
  onBatchUpdateSeasonal?: (updated: SeasonalWorker[]) => void;
  onBatchUpdateTeam?: (updated: TeamWorker[]) => void;
  onUpdateEmployee?: (updated: Employee) => void;
  onUpdateSeasonalWorker?: (updated: SeasonalWorker) => void;
  onGoToEmployeeList?: () => void;
  onGoToSeasonalAttendance?: () => void;
  onOpenMobileView?: (workerCode?: string) => void;
  seasonalCount?: number;
  forcedGroup?: 'PERMANENT' | 'SEASONAL' | 'TEAM';
  onManualSync?: () => Promise<void> | void;
  onSaveData?: () => Promise<void> | void;
  hasUnsavedChanges?: boolean;
  onOpenSupabaseModal?: () => void;
  cloudSyncStatus?: 'idle' | 'syncing' | 'synced' | 'error';
}

type DayStatusType = 'FULL' | 'HALF' | 'ABSENT' | 'LEAVE' | 'LATE' | 'OT_ONLY' | 'NONE';

/** Trạng thái hiện trên ô của một ngày công. */
function getDayStatus(detail: DailyAttendanceDetail | undefined): DayStatusType {
  if (!detail) return 'NONE';
  const hasOt = Number(detail.otHours || 0) > 0;
  if (detail.statusType === 'LEAVE') return 'LEAVE';
  if (detail.statusType === 'OT_ONLY' || (detail.statusType === 'ABSENT' && hasOt)) return 'OT_ONLY';
  if (detail.statusType === 'ABSENT') return 'ABSENT';
  if (detail.statusType === 'LATE') return 'LATE';
  if (detail.workUnits === 1) return 'FULL';
  if (detail.workUnits === 0.5) return 'HALF';
  return hasOt ? 'OT_ONLY' : 'NONE';
}

/** Ngày có đi làm (kể cả chỉ tăng ca), không tính vắng mặt / nghỉ phép. */
function isWorkedDayStatus(status: DayStatusType): boolean {
  return status !== 'NONE' && status !== 'ABSENT' && status !== 'LEAVE';
}

interface DayMeta {
  day: number;
  dateStr: string;
  dateLabel: string;
  dayOfWeek: string;
  isWeekend: boolean; // T7 or CN
  isSunday: boolean;
  isToday: boolean;
}

/**
 * Lấy chữ cái viết tắt từ Họ và Tên (VD: "Hán Văn Quang" -> "HVQ", "Hán Kiều Duy Phôn" -> "HKDP")
 */
// 1 dòng của Bản Chấm Công: chỉ vẽ lại khi dữ liệu dòng, ô đang chọn hoặc tháng thay đổi
type AttendanceRowProps = {
  worker: any;
  wIdx: number;
  days: unknown;
  projects: unknown;
  selectedDay: number | null;
  render: (worker: any, wIdx: number, selectedDay: number | null) => React.ReactNode;
};
const MemoAttendanceRow = React.memo(
  ({ worker, wIdx, selectedDay, render }: AttendanceRowProps) => <>{render(worker, wIdx, selectedDay)}</>,
  (a, b) =>
    a.worker === b.worker &&
    a.wIdx === b.wIdx &&
    a.days === b.days &&
    a.projects === b.projects &&
    a.selectedDay === b.selectedDay
);

function getInitials(fullName: string): string {
  if (!fullName) return 'NV';
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase();
  return parts
    .map((p) => p.charAt(0).toUpperCase())
    .join('')
    .slice(0, 4);
}

/**
 * Nếu nhân sự đã có sẵn số công (actualWorkDays) hoặc giờ tăng ca (overtimeHours) nhưng chưa có chi tiết từng ngày
 * trong tháng hiện tại, hàm này tự động khởi tạo lưới ngày khớp với tổng số công & giờ OT đó để hiển thị lên Timeline.
 */
function ensureMonthlyDaysForWorker(
  existingRecord: MonthlyAttendanceRecord | undefined,
  _month: number,
  _year: number,
  _daysMeta: DayMeta[],
  _actualWorkDays: number,
  _overtimeHours: number,
  _paidLeaveDays: number = 0,
  _unpaidLeaveDays: number = 0
): { [dayNumber: number]: DailyAttendanceDetail } {
  if (!existingRecord || !existingRecord.days || Object.keys(existingRecord.days).length === 0) {
    return {};
  }
  return existingRecord.days;
}

/**
 * Tính toán 5 chỉ số tổng hợp từ danh sách ngày trong tháng:
 * - Công (totalWorkDays)
 * - VM (Vắng mặt / Nghỉ không lương)
 * - ĐM (Đi muộn)
 * - NP (Nghỉ phép)
 * - Giờ TC (Tổng giờ tăng ca OT)
 */
function calculateRowTotalsFromDays(daysMap: { [dayNumber: number]: DailyAttendanceDetail }) {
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
    const status = rawStatus === 'ABSENT' && ot > 0 ? 'OT_ONLY' : rawStatus;

    if (status === 'LEAVE') {
      totalNP += 1;
    } else if (status === 'ABSENT') {
      totalVM += 1;
    } else if (status === 'LATE') {
      totalDM += 1;
      totalCong += units > 0 ? units : 1;
      totalOT += ot;
    } else if (status === 'OT_ONLY') {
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
    totalOT: Math.round(totalOT * 10) / 10,
  };
}

export const AttendanceTab: React.FC<AttendanceTabProps> = ({
  employees,
  seasonalWorkers = [],
  projects = [],
  config,
  onChangeMonthYear,
  onBatchUpdate,
  onBatchUpdateSeasonal,
  onUpdateEmployee,
  onUpdateSeasonalWorker,
  onOpenMobileView,
  forcedGroup,
  onManualSync,
  onSaveData,
  hasUnsavedChanges = false,
  onOpenSupabaseModal,
  cloudSyncStatus = 'idle',
}) => {
  const realDateInfo = useMemo(() => getRealCurrentDateInfo(), []);

  const [attendanceGroup, setAttendanceGroup] = useState<'PERMANENT' | 'SEASONAL' | 'TEAM'>(
    forcedGroup || 'PERMANENT'
  );

  useEffect(() => {
    if (forcedGroup) {
      setAttendanceGroup(forcedGroup);
    }
  }, [forcedGroup]);

  const currentMonth = config.month || realDateInfo.realMonth;
  const currentYear = config.year || realDateInfo.realYear;
  const monthKey = `${currentYear}-${String(currentMonth).padStart(2, '0')}`;
  const isViewingRealCurrentMonth =
    currentMonth === realDateInfo.realMonth && currentYear === realDateInfo.realYear;

  const [modifiedEmployees, setModifiedEmployees] = useState<Employee[]>(() =>
    employees.map((e) => syncEmployeeForMonth(e, currentMonth, currentYear, config.standardWorkDays || 26))
  );
  const [modifiedSeasonal, setModifiedSeasonal] = useState<SeasonalWorker[]>(() =>
    seasonalWorkers.map((w) => syncSeasonalWorkerForMonth(w, currentMonth, currentYear))
  );
  const [selectedDepartment, setSelectedDepartment] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  // Lọc nhanh theo Chu kỳ lương (chỉ áp dụng cho nhân viên Thời vụ)
  const [cycleFilter, setCycleFilter] = useState<'ALL' | '1_WEEK' | '2_WEEKS' | '1_MONTH'>('ALL');
  const [teamFilter, setTeamFilter] = useState<string>('ALL');
  // Lọc theo Dự án (id dự án): chỉ hiện thợ có ít nhất 1 ngày đi làm ở dự án đó trong tháng đang xem
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [shareModalTargetId, setShareModalTargetId] = useState<string | null>(null);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  usePeriodLocks();

  // Ô ngày đang được mở Popover chỉnh sửa nhanh
  const [editingCell, setEditingCell] = useState<{
    workerCode: string;
    workerName: string;
    day: number;
    dateStr: string;
    dayOfWeek: string;
  } | null>(null);
  const [customOtInput, setCustomOtInput] = useState<string>('');
  // Dự án chọn trước cho ô ngày CHƯA chấm công (null = chưa chọn)
  const [pendingProject, setPendingProject] = useState<string | null>(null);
  useEffect(() => {
    setPendingProject(null);
  }, [editingCell?.workerCode, editingCell?.day]);

  useEffect(() => {
    setModifiedEmployees(
      employees.map((e) =>
        syncEmployeeForMonth(e, currentMonth, currentYear, config.standardWorkDays || 26)
      )
    );
  }, [employees, currentMonth, currentYear, config.standardWorkDays]);

  useEffect(() => {
    setModifiedSeasonal(
      seasonalWorkers.map((w) => syncSeasonalWorkerForMonth(w, currentMonth, currentYear))
    );
  }, [seasonalWorkers, currentMonth, currentYear]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // Danh sách các ngày thực tế của tháng đang chọn (1 -> 28/29/30/31)
  const daysInMonthMeta: DayMeta[] = useMemo(() => {
    const totalDays = new Date(currentYear, currentMonth, 0).getDate();
    const mStr = String(currentMonth).padStart(2, '0');
    const list: DayMeta[] = [];
    for (let d = 1; d <= totalDays; d++) {
      const dStr = String(d).padStart(2, '0');
      const dateLabel = `${dStr}/${mStr}`;
      const info = getDayOfWeekInfo(dateLabel, currentYear, currentMonth);
      list.push({
        day: d,
        dateStr: `${dStr}/${mStr}/${currentYear}`,
        dateLabel,
        dayOfWeek: info.dayOfWeek,
        isWeekend: info.dayOfWeek === 'T7' || info.dayOfWeek === 'CN',
        isSunday: info.isSunday,
        isToday: isViewingRealCurrentMonth && d === realDateInfo.realDay,
      });
    }
    return list;
  }, [currentMonth, currentYear, isViewingRealCurrentMonth, realDateInfo.realDay]);

  // Chỉ lấy nhân sự có trạng thái Đang làm việc (ACTIVE)
  const activeEmployees = useMemo(() => {
    return modifiedEmployees.filter((e) => (e.status || 'ACTIVE') === 'ACTIVE');
  }, [modifiedEmployees]);

  const activeSeasonal = useMemo(() => {
    return modifiedSeasonal.filter(
      (w) => (w.status || 'ACTIVE') === 'ACTIVE' && w.payrollCycleType !== 'TEAM'
    );
  }, [modifiedSeasonal]);

  // Danh sách Phòng ban / Bộ phận (hoặc Dự án / Tổ đội cho Thời vụ)
  const departmentList = useMemo(() => {
    const set = new Set<string>();
    if (attendanceGroup === 'PERMANENT') {
      activeEmployees.forEach((e) => {
        if (e.department) set.add(e.department);
      });
    } else {
      activeSeasonal.forEach((w) => {
        set.add(w.project || w.teamName || w.trade || 'Công trình thi công');
      });
    }
    return Array.from(set);
  }, [attendanceGroup, activeEmployees, activeSeasonal]);

  // Nhóm nhân sự theo Phòng ban / Dự án giống hệt giao diện Timeline
  const groupedSections = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase();
    if (attendanceGroup === 'PERMANENT') {
      const filtered = (
        selectedDepartment === 'ALL'
          ? activeEmployees
          : activeEmployees.filter((e) => e.department === selectedDepartment)
      ).filter((e) => {
        if (!keyword) return true;
        return (
          // Chỉ tìm theo tên và mã để gõ "tho" không ra cả người có chức danh/phòng ban chứa chữ đó
          searchIncludes(e.fullName, keyword) ||
          searchIncludes(e.code, keyword)
        );
      });

      const groupsMap = new Map<string, Employee[]>();
      filtered.forEach((emp) => {
        const dept = emp.department || 'Phòng ban chung';
        if (!groupsMap.has(dept)) groupsMap.set(dept, []);
        groupsMap.get(dept)!.push(emp);
      });

      return Array.from(groupsMap.entries()).map(([groupName, items]) => ({
        groupName,
        items: items.map((e) => {
          const syncedEmp = syncEmployeeForMonth(
            e,
            currentMonth,
            currentYear,
            config.standardWorkDays || 26
          );
          const daysMap = ensureMonthlyDaysForWorker(
            syncedEmp.monthlyAttendance?.[monthKey],
            currentMonth,
            currentYear,
            daysInMonthMeta,
            syncedEmp.actualWorkDays || 0,
            syncedEmp.overtimeHours || 0,
            syncedEmp.paidLeaveDays || 0,
            syncedEmp.unpaidLeaveDays || 0
          );
          const totals = calculateRowTotalsFromDays(daysMap);
          const isParticipating =
            totals.totalCong > 0 ||
            totals.totalOT > 0 ||
            totals.totalNP > 0;
          const livePayrollEmp = recomputeEmployeePayroll({
            ...syncedEmp,
            actualWorkDays: totals.totalCong,
            overtimeHours: totals.totalOT,
            paidLeaveDays: totals.totalNP,
            unpaidLeaveDays: totals.totalVM,
            selectedForAttendance: isParticipating,
          });
          return {
            id: syncedEmp.id,
            code: syncedEmp.code,
            fullName: syncedEmp.fullName,
            group: syncedEmp.department,
            daysMap,
            totals,
            isParticipating,
            netSalary: livePayrollEmp.netSalary || 0,
            rawEmployee: livePayrollEmp,
          };
        }),
      }));
    } else {
      const filtered = (
        selectedDepartment === 'ALL'
          ? activeSeasonal
          : activeSeasonal.filter(
              (w) => (w.project || w.teamName || w.trade || 'Công trình thi công') === selectedDepartment
            )
      ).filter((w) => {
        if (cycleFilter !== 'ALL' && (w.payrollCycleType || '1_MONTH') !== cycleFilter) return false;
        if (teamFilter === '__NONE__' && w.teamName) return false;
        if (teamFilter !== 'ALL' && teamFilter !== '__NONE__' && w.teamName !== teamFilter) return false;
        if (!keyword) return true;
        return (
          // Chỉ tìm theo tên và mã: trước đây tìm cả nghề "Thợ ..." nên gõ "Thọ" ra cả người khác
          searchIncludes(w.fullName, keyword) ||
          searchIncludes(w.code, keyword)
        );
      });

      const groupsMap = new Map<string, SeasonalWorker[]>();
      filtered.forEach((w) => {
        const grp = w.project || w.teamName || w.trade || 'Công trình thi công';
        if (!groupsMap.has(grp)) groupsMap.set(grp, []);
        groupsMap.get(grp)!.push(w);
      });

      return Array.from(groupsMap.entries()).map(([groupName, items]) => ({
        groupName,
        items: items.map((w) => {
          const syncedW = syncSeasonalWorkerForMonth(w, currentMonth, currentYear);
          const daysMap = ensureMonthlyDaysForWorker(
            syncedW.monthlyAttendance?.[monthKey],
            currentMonth,
            currentYear,
            daysInMonthMeta,
            syncedW.actualWorkDays || 0,
            syncedW.overtimeHours || 0,
            0,
            0
          );
          const totals = calculateRowTotalsFromDays(daysMap);
          const isParticipating = totals.totalCong > 0 || totals.totalOT > 0;
          const livePayrollW = recomputeSeasonalWorkerPayroll({
            ...syncedW,
            actualWorkDays: totals.totalCong,
            overtimeHours: totals.totalOT,
          });
          return {
            id: syncedW.id,
            code: syncedW.code,
            fullName: syncedW.fullName,
            group: grpNameOrTrade(syncedW),
            daysMap,
            totals,
            isParticipating,
            netSalary: livePayrollW.netSalary || 0,
            rawSeasonal: livePayrollW,
          };
        }),
      }));
    }
  }, [
    attendanceGroup,
    selectedDepartment,
    searchTerm,
    cycleFilter,
    teamFilter,
    activeEmployees,
    activeSeasonal,
    monthKey,
    currentMonth,
    currentYear,
    daysInMonthMeta,
    config.standardWorkDays,
  ]);

  // Dự án đang lọc; dự án đã bị xóa khỏi Bản Dự Án thì coi như không lọc
  const filteredProject =
    attendanceGroup === 'PERMANENT' ? undefined : projects.find((p) => p.id === projectFilter);

  // Các dòng hiện trên bảng sau khi lọc theo dự án. Việc đọc / ghi ngày công vẫn dùng groupedSections (đủ mọi thợ),
  // vì thợ có thể rời bộ lọc ngay khi đang sửa ô (đổi dự án của ngày duy nhất) mà dữ liệu tháng không được mất.
  const editingWorkerCode = editingCell?.workerCode;
  const displayedSections = useMemo(() => {
    if (!filteredProject) return groupedSections;
    const items = (groupedSections as Array<{ groupName: string; items: any[] }>)
      .flatMap((sec) => sec.items)
      .filter(
        (item) =>
          item.code === editingWorkerCode ||
          daysInMonthMeta.some((dm) => {
            const detail: DailyAttendanceDetail | undefined = item.daysMap[dm.day];
            return (
              isWorkedDayStatus(getDayStatus(detail)) &&
              getDayProject(detail, dm.dateStr, item.rawSeasonal?.project, projects)?.id === filteredProject.id
            );
          })
      );
    return items.length > 0 ? [{ groupName: filteredProject.name, items }] : [];
  }, [groupedSections, filteredProject, editingWorkerCode, daysInMonthMeta, projects]);

  // Các nút trong từng dòng luôn gọi bản hàm mới nhất (dòng không đổi thì không cần vẽ lại)
  const rowActionsRef = useRef<{
    handleClearMonthForWorker: (code: string) => void;
    handleFillFullMonthForWorker: (code: string) => void;
  }>({ handleClearMonthForWorker: () => {}, handleFillFullMonthForWorker: () => {} });

  // Vẽ 1 dòng nhân sự của Bản Chấm Công. Dòng chỉ được vẽ lại khi dữ liệu của chính dòng đó đổi
  // (bấm chọn 1 ô / đóng hộp chấm công không còn phải vẽ lại cả bảng ~2.000 ô).
  const renderAttendanceRow = (worker: any, wIdx: number, selectedDay: number | null) => {
    const initials = getInitials(worker.fullName);
    return (
                    <tr
                      data-att-row={wIdx}
                      className="hover:bg-orange-50/30 transition-colors group"
                    >
                      {/* Cột Nhân Sự + Trạng thái Tham gia chấm công (Sticky Left) */}
                      <td className="py-1.5 px-2.5 sticky left-0 z-20 bg-white group-hover:bg-orange-50/40 border-r border-slate-100">
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className={`w-7 h-7 rounded-full text-white font-bold text-[10px] flex items-center justify-center shrink-0 shadow-2xs ${
                                worker.isParticipating ? 'bg-[#e86c3a]' : 'bg-slate-400'
                              }`}
                            >
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate leading-tight">
                                <span className="font-bold text-slate-800 text-[12px]">
                                  {worker.fullName}
                                </span>{' '}
                                <span className="text-slate-500 font-medium text-[10px]">
                                  ({worker.code})
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (worker.isParticipating && worker.totals.totalCong > 0) {
                                      rowActionsRef.current.handleClearMonthForWorker(worker.code);
                                    } else {
                                      rowActionsRef.current.handleFillFullMonthForWorker(worker.code);
                                    }
                                  }}
                                  className={`px-1.5 py-0.2 rounded text-[9px] font-bold transition cursor-pointer inline-flex items-center gap-1 ${
                                    worker.isParticipating
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                      : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-emerald-50 hover:text-emerald-700'
                                  }`}
                                  title={
                                    worker.isParticipating
                                      ? 'Nhân viên đang tham gia chấm công (Đã tự động nhảy lương bên Bản Lương). Bấm để xóa trắng công.'
                                      : 'Nhân viên chưa chấm công. Bấm vào đây để bật Tham gia chấm công (đủ công chuẩn) và nhảy lương ngay!'
                                  }
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      worker.isParticipating ? 'bg-emerald-500' : 'bg-slate-400'
                                    }`}
                                  />
                                  <span>
                                    {worker.isParticipating
                                      ? 'Tham gia chấm công'
                                      : 'Chưa chấm công (Bấm để chấm)'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Nút lấy link chấm công cá nhân nhanh khi rê chuột */}
                          <button
                            type="button"
                            onClick={() => {
                              setShareModalTargetId(String(worker.code));
                              setIsShareModalOpen(true);
                            }}
                            className="opacity-60 group-hover:opacity-100 p-1 rounded hover:bg-emerald-50 text-emerald-600 transition cursor-pointer shrink-0"
                            title={`Gửi link chấm công cá nhân cho ${worker.fullName}`}
                          >
                            <Smartphone className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>

                      {/* Các ô ngày 1 -> 30/31 (Icon nhỏ gọn giống mẫu Timeline) */}
                      {daysInMonthMeta.map((dm) => {
                        const dRec = worker.daysMap[dm.day];
                        const rawOt = Number(dRec?.otHours || 0);
                        const status = getDayStatus(dRec);

                        const otHours = status === 'ABSENT' || status === 'LEAVE' ? 0 : rawOt;
                        const isSelectedCell = selectedDay === dm.day;
                        // Số dự án (01, 02...) của ngày có đi làm; nhân viên chính thức chỉ hiện khi ngày đó có ghi dự án
                        const isWorkedDay = isWorkedDayStatus(status);
                        const dayProject =
                          !isWorkedDay || worker.rawSeasonal?.payrollCycleType === 'TEAM'
                            ? undefined
                            : worker.rawSeasonal
                            ? getDayProject(dRec, dm.dateStr, worker.rawSeasonal.project, projects)
                            : findProjectByName(dRec?.location, projects);
                        const projectCode = getProjectShortCode(dayProject, projects);

                        return (
                          <td
                            key={dm.day}
                            className={`p-0.5 text-center align-middle relative ${
                              dm.isToday ? 'bg-amber-50/50' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCell({
                                  workerCode: worker.code,
                                  workerName: worker.fullName,
                                  day: dm.day,
                                  dateStr: dm.dateStr,
                                  dayOfWeek: dm.dayOfWeek,
                                })
                              }
                              title={`${worker.fullName} - Ngày ${dm.dateStr} (${dm.dayOfWeek}): ${
                                status === 'FULL'
                                  ? '1.0 công'
                                  : status === 'HALF'
                                  ? '0.5 công'
                                  : status === 'OT_ONLY'
                                  ? 'Chỉ tăng ca (0 công chính)'
                                  : status === 'ABSENT'
                                  ? 'Vắng mặt (VM)'
                                  : status === 'LEAVE'
                                  ? 'Nghỉ phép (NP)'
                                  : status === 'LATE'
                                  ? 'Đi muộn (ĐM)'
                                  : 'Chưa chấm'
                              }${otHours > 0 ? ` + ${otHours}h tăng ca` : ''}${dayProject?.name || dRec?.location ? ` • ${dayProject?.name || dRec?.location}` : ''}`}
                              className={`w-7 h-7 mx-auto rounded-md flex items-center justify-center relative cursor-pointer transition-all ${
                                isSelectedCell
                                  ? 'ring-2 ring-[#e85d2a] scale-110 z-20'
                                  : 'hover:scale-105'
                              } ${
                                status === 'FULL' || status === 'HALF'
                                  ? 'bg-[#4caf50] text-white shadow-2xs'
                                  : status === 'OT_ONLY'
                                  ? 'bg-orange-500 text-white shadow-2xs'
                                  : status === 'ABSENT'
                                  ? 'bg-[#ef5350] text-white shadow-2xs'
                                  : status === 'LEAVE'
                                  ? 'bg-[#2196f3] text-white shadow-2xs'
                                  : status === 'LATE'
                                  ? 'bg-amber-500 text-white shadow-2xs'
                                  : dm.isWeekend
                                  ? 'bg-slate-100/90 text-slate-400 hover:bg-slate-200/70'
                                  : 'bg-slate-50/90 text-slate-400 hover:bg-slate-100'
                              }`}
                            >
                              {status === 'FULL' && (
                                <Check className="w-3.5 h-3.5 stroke-[3]" />
                              )}
                              {status === 'HALF' && (
                                <span className="text-[11px] font-extrabold leading-none">
                                  ½
                                </span>
                              )}
                              {status === 'OT_ONLY' && (
                                <span className="text-[9px] font-black leading-none">
                                  TC
                                </span>
                              )}
                              {status === 'ABSENT' && (
                                <X className="w-3.5 h-3.5 stroke-[3]" />
                              )}
                              {status === 'LEAVE' && (
                                <Calendar className="w-3.5 h-3.5 stroke-[2.5]" />
                              )}
                              {status === 'LATE' && (
                                <span className="text-[9px] font-black leading-none">
                                  ĐM
                                </span>
                              )}
                              {status === 'NONE' && (
                                <span className="text-[11px] font-bold text-slate-400 leading-none">
                                  ·
                                </span>
                              )}

                              {/* Badge số giờ tăng ca (OT) màu cam ở góc trên bên phải */}
                              {otHours > 0 && (
                                <span className="absolute -top-1.5 -right-1 bg-[#f57c00] text-white text-[8px] font-extrabold px-1 py-0 rounded-full leading-tight shadow-2xs border border-white/60">
                                  {otHours}h
                                </span>
                              )}

                              {/* Số dự án đã chọn cho ngày này ở cạnh dưới ô */}
                              {projectCode && (
                                <span
                                  data-project-code={projectCode}
                                  className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 bg-slate-800 text-white text-[8px] font-extrabold px-1 py-0 rounded-full leading-tight shadow-2xs border border-white/60 whitespace-nowrap"
                                >
                                  {projectCode}
                                </span>
                              )}
                            </button>
                          </td>
                        );
                      })}

                      {/* 6 Cột Tổng Hợp Cuối Dòng: Công | VM | ĐM | NP | Giờ TC | Thực lĩnh (Bản Lương) */}
                      <td className="py-1.5 px-1 text-center">
                        <span className="inline-block w-full py-1 px-1 rounded-md bg-emerald-50 text-emerald-600 font-extrabold text-[11px]">
                          {worker.totals.totalCong}
                        </span>
                      </td>
                      <td className="py-1.5 px-1 text-center">
                        <span className="inline-block w-full py-1 px-1 rounded-md bg-rose-50 text-rose-600 font-extrabold text-[11px]">
                          {worker.totals.totalVM}
                        </span>
                      </td>
                      <td className="py-1.5 px-1 text-center">
                        <span className="inline-block w-full py-1 px-1 rounded-md bg-amber-50 text-amber-600 font-extrabold text-[11px]">
                          {worker.totals.totalDM}
                        </span>
                      </td>
                      <td className="py-1.5 px-1 text-center">
                        <span className="inline-block w-full py-1 px-1 rounded-md bg-sky-50 text-sky-600 font-extrabold text-[11px]">
                          {worker.totals.totalNP}
                        </span>
                      </td>
                      <td className="py-1.5 px-1.5 text-center">
                        <span className="inline-block w-full py-1 px-1 rounded-md bg-orange-50 text-orange-600 font-extrabold text-[11px]">
                          {worker.totals.totalOT}
                        </span>
                      </td>
                      <td className="py-1.5 px-2 text-right">
                        <span
                          className={`inline-block w-full py-1 px-1.5 rounded-md font-extrabold text-[11px] font-mono ${
                            worker.netSalary > 0
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-slate-50 text-slate-400'
                          }`}
                          title="Lương thực lĩnh tự động đồng bộ sang Bản Lương"
                        >
                          {worker.netSalary > 0 ? `${formatNumberOnly(worker.netSalary)} đ` : '0 đ'}
                        </span>
                      </td>
                    </tr>
    );
  };

  // CHỈ VẼ NHỮNG DÒNG ĐANG NHÌN THẤY trong khung cuộn Bản Chấm Công (+ dư mỗi phía ~10 dòng).
  // Bảng nhiều nhân sự x 31 ngày có hơn 2.000 ô: vẽ hết làm mở tab & bấm ô bị khựng.
  // Chỉ là cách hiển thị: dữ liệu, tổng công, tìm kiếm... vẫn tính trên toàn bộ danh sách.
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const [scrollView, setScrollView] = useState({ top: 0, height: 700 });
  const [rowHeights, setRowHeights] = useState({ row: 56, header: 46 });
  const scrollRafRef = useRef<number | null>(null);
  const handleTableScroll = () => {
    if (scrollRafRef.current != null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = tableScrollRef.current;
      if (!el) return;
      setScrollView((prev) =>
        Math.abs(prev.top - el.scrollTop) < 8 && prev.height === el.clientHeight
          ? prev
          : { top: el.scrollTop, height: el.clientHeight }
      );
    });
  };
  useEffect(
    () => () => {
      if (scrollRafRef.current != null) window.cancelAnimationFrame(scrollRafRef.current);
    },
    []
  );

  const flatTableEntries = useMemo(() => {
    const entries: Array<
      | { kind: 'header'; key: string; groupName: string; top: number }
      | { kind: 'row'; key: string; worker: any; wIdx: number; top: number }
    > = [];
    let top = 0;
    displayedSections.forEach((section) => {
      entries.push({ kind: 'header', key: `h_${section.groupName}`, groupName: section.groupName, top });
      top += rowHeights.header;
      section.items.forEach((worker: any, wIdx: number) => {
        entries.push({ kind: 'row', key: `${worker.code || worker.id}_${wIdx}`, worker, wIdx, top });
        top += rowHeights.row;
      });
    });
    return { entries, total: top };
  }, [displayedSections, rowHeights]);

  const VIRTUAL_BUFFER_PX = 600;
  const visibleRange = useMemo(() => {
    const { entries } = flatTableEntries;
    const from = scrollView.top - VIRTUAL_BUFFER_PX;
    const to = scrollView.top + scrollView.height + VIRTUAL_BUFFER_PX;
    let start = 0;
    while (start < entries.length - 1 && entries[start + 1].top <= from) start++;
    let end = start;
    while (end < entries.length - 1 && entries[end + 1].top < to) end++;
    return { start, end };
  }, [flatTableEntries, scrollView]);

  // Đo chiều cao thật của 1 dòng / 1 tiêu đề để khoảng trống trên-dưới khớp với bảng thật
  useLayoutEffect(() => {
    const tbody = tbodyRef.current;
    if (!tbody) return;
    const rows = tbody.querySelectorAll<HTMLTableRowElement>('tr[data-att-row]');
    const header = tbody.querySelector<HTMLTableRowElement>('tr[data-att-header]');
    let row = rowHeights.row;
    if (rows.length >= 2) {
      const first = rows[0];
      const last = rows[rows.length - 1];
      const span = last.offsetTop - first.offsetTop;
      const headersBetween = (Array.prototype.slice.call(tbody.querySelectorAll('tr[data-att-header]')) as HTMLTableRowElement[]).filter(
        (h) => h.offsetTop > first.offsetTop && h.offsetTop < last.offsetTop
      );
      const headerSum = headersBetween.reduce((sum, h) => sum + h.offsetHeight, 0);
      row = (span - headerSum) / (rows.length - 1);
    } else if (rows.length === 1) {
      row = rows[0].offsetHeight;
    }
    const headerH = header ? header.offsetHeight : rowHeights.header;
    if (row > 0 && (Math.abs(row - rowHeights.row) > 0.5 || Math.abs(headerH - rowHeights.header) > 0.5)) {
      setRowHeights({ row, header: headerH });
    }
  });

  function grpNameOrTrade(w: SeasonalWorker) {
    return w.project || w.trade || 'Thời vụ';
  }

  // Cập nhật dữ liệu 1 dòng nhân sự (Lưu vào monthlyAttendance VÀ cập nhật trực tiếp Công + Giờ TC + Trạng thái Tham gia chấm công sang Bản Lương)
  const applyWorkerDaysMapUpdate = (
    workerCode: string,
    nextDaysMap: { [dayNumber: number]: DailyAttendanceDetail },
    explicitReplacement: boolean = false,
    mergeMeta?: { singleDayUpdate?: boolean; deletedDays?: number[]; explicitClearMonth?: boolean }
  ) => {
    // KỲ ĐÃ CHỐT LƯƠNG: ngày đã chốt của thợ này giữ nguyên, không cho sửa/xóa.
    {
      const liveMap = getCurrentDaysMapForWorker(workerCode);
      const guardedMap: { [dayNumber: number]: DailyAttendanceDetail } = { ...nextDaysMap };
      let blocked = 0;
      daysInMonthMeta.forEach((dm) => {
        if (!isDayLockedFor(workerCode, currentYear, currentMonth, dm.day)) return;
        const before = liveMap[dm.day];
        const after = guardedMap[dm.day];
        if (JSON.stringify(before || null) !== JSON.stringify(after || null)) blocked += 1;
        if (before) guardedMap[dm.day] = before;
        else delete guardedMap[dm.day];
      });
      if (blocked > 0) {
        const lockedSet = new Set(
          daysInMonthMeta
            .filter((dm) => isDayLockedFor(workerCode, currentYear, currentMonth, dm.day))
            .map((dm) => dm.day)
        );
        const changedOther = daysInMonthMeta.some(
          (dm) =>
            !lockedSet.has(dm.day) &&
            JSON.stringify(liveMap[dm.day] || null) !== JSON.stringify(guardedMap[dm.day] || null)
        );
        setToastMessage(
          `🔒 Ngày đã CHỐT LƯƠNG — không sửa được. Muốn sửa, vào Bản Lương bấm "Mở chốt" kỳ đó trước.`
        );
        if (!changedOther) return;
        nextDaysMap = guardedMap;
        if (mergeMeta?.deletedDays) {
          mergeMeta = {
            ...mergeMeta,
            deletedDays: mergeMeta.deletedDays.filter((d) => !lockedSet.has(d)),
          };
        }
      }
    }
    if (attendanceGroup === 'PERMANENT') {
      let updatedSingleEmp: Employee | null = null;
      const updatedList = modifiedEmployees.map((emp) => {
        if (emp.code === workerCode) {
          const syncedEmp = syncEmployeeForMonth(
            emp,
            currentMonth,
            currentYear,
            config.standardWorkDays || 26
          );
          const currentBaseMap = explicitReplacement
            ? {}
            : ensureMonthlyDaysForWorker(
                syncedEmp.monthlyAttendance?.[monthKey],
                currentMonth,
                currentYear,
                daysInMonthMeta,
                syncedEmp.actualWorkDays || 0,
                syncedEmp.overtimeHours || 0,
                syncedEmp.paidLeaveDays || 0,
                syncedEmp.unpaidLeaveDays || 0
              );
          const stampIso = new Date().toISOString();
          const finalMap: { [dayNumber: number]: DailyAttendanceDetail } = {
            ...currentBaseMap,
            ...nextDaysMap,
          };
          Object.keys(finalMap).forEach((k) => {
            const dNum = Number(k);
            const item = finalMap[dNum];
            if (!item || (item.workUnits === 0 && !item.statusType && (item.otHours || 0) === 0)) {
              delete finalMap[dNum];
            } else if (!item.updatedAt) {
              finalMap[dNum] = { ...item, updatedAt: stampIso };
            }
          });
          const recalcTotals = calculateRowTotalsFromDays(finalMap);
          const hasAttendance =
            recalcTotals.totalCong > 0 ||
            recalcTotals.totalOT > 0 ||
            recalcTotals.totalNP > 0;

          const updatedMonthRecord: MonthlyAttendanceRecord = {
            monthKey,
            month: currentMonth,
            year: currentYear,
            totalWorkDays: recalcTotals.totalCong,
            totalOtHours: recalcTotals.totalOT,
            days: finalMap,
            lastSubmittedAt: stampIso,
            submittedBy: 'MANUAL_USER',
            ...(mergeMeta?.singleDayUpdate ? { __singleDayUpdate: true } : {}),
            ...(mergeMeta?.deletedDays && mergeMeta.deletedDays.length > 0
              ? { __deletedDays: mergeMeta.deletedDays }
              : {}),
            ...(mergeMeta?.explicitClearMonth ? { __explicitClearMonth: true } : {}),
          } as any;

          const nextEmp: Employee = recomputeEmployeePayroll({
            ...syncedEmp,
            actualWorkDays: recalcTotals.totalCong,
            overtimeHours: recalcTotals.totalOT,
            paidLeaveDays: recalcTotals.totalNP,
            unpaidLeaveDays: recalcTotals.totalVM,
            selectedForAttendance: hasAttendance,
            monthlyAttendance: {
              ...(syncedEmp.monthlyAttendance || {}),
              [monthKey]: updatedMonthRecord,
            },
          });
          updatedSingleEmp = nextEmp;
          try {
            localStorage.setItem(
              `pncons_mobile_days_${nextEmp.code}_${currentYear}_${currentMonth}`,
              JSON.stringify(finalMap)
            );
          } catch {}
          return nextEmp;
        }
        return emp;
      });
      setModifiedEmployees(updatedList);
      if (updatedSingleEmp && onUpdateEmployee) {
        onUpdateEmployee(updatedSingleEmp);
      } else {
        onBatchUpdate(updatedList);
      }
    } else {
      let updatedSingleWorker: SeasonalWorker | null = null;
      const updatedList = modifiedSeasonal.map((w) => {
        if (w.code === workerCode) {
          const syncedW = syncSeasonalWorkerForMonth(w, currentMonth, currentYear);
          const currentBaseMap = explicitReplacement
            ? {}
            : ensureMonthlyDaysForWorker(
                syncedW.monthlyAttendance?.[monthKey],
                currentMonth,
                currentYear,
                daysInMonthMeta,
                syncedW.actualWorkDays || 0,
                syncedW.overtimeHours || 0,
                0,
                0
              );
          const finalMap = { ...currentBaseMap, ...nextDaysMap };
          Object.keys(finalMap).forEach((k) => {
            const dNum = Number(k);
            const item = finalMap[dNum];
            if (!item || (item.workUnits === 0 && !item.statusType && (item.otHours || 0) === 0)) {
              delete finalMap[dNum];
            }
          });

          const updatedFromHelper = updateWorkerMonthlyAttendance(
            syncedW,
            currentYear,
            currentMonth,
            finalMap,
            'MANUAL_USER'
          );
          const helperMonthRec = updatedFromHelper.monthlyAttendance?.[monthKey];
          const workerWithMergeMeta: SeasonalWorker =
            mergeMeta && helperMonthRec
              ? {
                  ...updatedFromHelper,
                  monthlyAttendance: {
                    ...(updatedFromHelper.monthlyAttendance || {}),
                    [monthKey]: {
                      ...helperMonthRec,
                      ...(mergeMeta.singleDayUpdate ? { __singleDayUpdate: true } : {}),
                      ...(mergeMeta.deletedDays && mergeMeta.deletedDays.length > 0
                        ? { __deletedDays: mergeMeta.deletedDays }
                        : {}),
                      ...(mergeMeta.explicitClearMonth ? { __explicitClearMonth: true } : {}),
                    } as any,
                  },
                }
              : updatedFromHelper;
          const nextWorker = recomputeSeasonalWorkerPayroll(workerWithMergeMeta);
          updatedSingleWorker = nextWorker;
          try {
            localStorage.setItem(
              `pncons_mobile_days_${nextWorker.code}_${currentYear}_${currentMonth}`,
              JSON.stringify(nextWorker.monthlyAttendance?.[monthKey]?.days || {})
            );
          } catch {}
          return nextWorker;
        }
        return w;
      });
      setModifiedSeasonal(updatedList);
      if (updatedSingleWorker && onUpdateSeasonalWorker) {
        onUpdateSeasonalWorker(updatedSingleWorker);
      } else {
        onBatchUpdateSeasonal?.(updatedList);
      }
    }
  };

  // Cập nhật AN TOÀN ĐÚNG 1 NGÀY trên bản ghi gốc của nhân sự (TUYỆT ĐỐI KHÔNG bao giờ xóa mất các ngày khác trong tháng!)
  const applySingleDayCellUpdate = (
    workerCode: string,
    day: number,
    nextDetail: DailyAttendanceDetail | null
  ) => {
    const liveWorkerMap = getCurrentDaysMapForWorker(workerCode);
    if (attendanceGroup === 'PERMANENT') {
      const targetEmp = modifiedEmployees.find((e) => e.code === workerCode);
      const rawExisting = targetEmp?.monthlyAttendance?.[monthKey]?.days || {};
      const mergedMap: { [dayNumber: number]: DailyAttendanceDetail } = {
        ...rawExisting,
        ...liveWorkerMap,
      };
      if (nextDetail === null) {
        delete mergedMap[day];
        delete (mergedMap as any)[String(day)];
      } else {
        mergedMap[day] = nextDetail;
      }
      applyWorkerDaysMapUpdate(workerCode, mergedMap, true, {
        singleDayUpdate: true,
        deletedDays: nextDetail === null ? [day] : [],
      });
    } else {
      const targetSea = modifiedSeasonal.find((w) => w.code === workerCode);
      const rawExisting = targetSea?.monthlyAttendance?.[monthKey]?.days || {};
      const mergedMap: { [dayNumber: number]: DailyAttendanceDetail } = {
        ...rawExisting,
        ...liveWorkerMap,
      };
      if (nextDetail === null) {
        delete mergedMap[day];
        delete (mergedMap as any)[String(day)];
      } else {
        mergedMap[day] = nextDetail;
      }
      applyWorkerDaysMapUpdate(workerCode, mergedMap, true, {
        singleDayUpdate: true,
        deletedDays: nextDetail === null ? [day] : [],
      });
    }
  };

  // Lấy bản đồ ngày hiện tại của 1 nhân sự
  const getCurrentDaysMapForWorker = (workerCode: string): { [dayNumber: number]: DailyAttendanceDetail } => {
    for (const sec of groupedSections) {
      const found = sec.items.find((it) => it.code === workerCode);
      if (found) return { ...found.daysMap };
    }
    return {};
  };

  // Dự án mặc định cho ngày MỚI chấm: tiếp tục dự án của ngày chấm gần nhất trước đó (tháng này, rồi tháng trước)
  // để thợ đã chuyển công trình không phải chọn lại mỗi ngày. Chưa từng ghi dự án -> theo hồ sơ thợ.
  const getDefaultLocationForNewDay = (workerCode: string, day: number): string | undefined => {
    if (attendanceGroup === 'PERMANENT') return undefined;
    const prevMonthKey =
      currentMonth === 1
        ? `${currentYear - 1}-12`
        : `${currentYear}-${String(currentMonth - 1).padStart(2, '0')}`;
    const lastMarked = (days: { [dayNumber: number]: DailyAttendanceDetail }, beforeDay: number) =>
      Object.entries(days)
        .filter(([k, d]) => d && Number(k) < beforeDay && ((d.workUnits || 0) > 0 || (d.otHours || 0) > 0))
        .sort(([a], [b]) => Number(b) - Number(a))[0]?.[1];
    const worker = modifiedSeasonal.find((w) => w.code === workerCode);
    const prevMonthDays = worker?.monthlyAttendance?.[prevMonthKey]?.days || {};
    const last = lastMarked(getCurrentDaysMapForWorker(workerCode), day) || lastMarked(prevMonthDays, 32);
    return (
      findProjectByName(last?.location, projects) ||
      getUnrecordedDayProject(`${day}/${currentMonth}/${currentYear}`, worker?.project, projects)
    )?.name;
  };

  const getLocationForDay = (
    workerCode: string,
    day: number,
    prev: DailyAttendanceDetail | undefined
  ): string | undefined => {
    if (prev) return prev.location;
    if (pendingProject !== null && editingCell?.workerCode === workerCode && editingCell.day === day) {
      return pendingProject || undefined;
    }
    return getDefaultLocationForNewDay(workerCode, day);
  };

  // Đổi dự án của 1 ngày công thời vụ
  const handleSelectDayProject = (workerCode: string, day: number, projectName: string) => {
    const prev = getCurrentDaysMapForWorker(workerCode)[day];
    if (!prev) {
      setPendingProject(projectName);
      return;
    }
    // Ghi chú tự sinh từ app điện thoại ("Thi công tại ...") phải đi theo dự án mới
    const autoNote = prev.note?.match(/^(Thi công|Tăng ca) tại /);
    applySingleDayCellUpdate(workerCode, day, {
      ...prev,
      location: projectName || undefined,
      note: autoNote ? (projectName ? `${autoNote[1]} tại ${projectName}` : '') : prev.note,
      updatedAt: new Date().toISOString(),
    });
  };

  // Thay đổi trạng thái ngày (Đủ công, Nửa công, Vắng mặt, Nghỉ phép, Đi muộn, Chỉ tăng ca, Xóa trống)
  const handleSelectDayStatus = (workerCode: string, day: number, dateStr: string, status: DayStatusType) => {
    const baseMap = getCurrentDaysMapForWorker(workerCode);
    const prev = baseMap[day];

    if (status === 'NONE') {
      if (editingCell && editingCell.workerCode === workerCode && editingCell.day === day) {
        setCustomOtInput('');
      }
      applySingleDayCellUpdate(workerCode, day, null);
      return;
    }

    const workUnits =
      status === 'FULL' || status === 'LATE' ? 1 : status === 'HALF' ? 0.5 : 0;
    const otHours =
      status === 'ABSENT' || status === 'LEAVE'
        ? 0
        : status === 'OT_ONLY'
        ? Math.max(prev?.otHours || 0, 4)
        : prev?.otHours || 0;
    const nextDetail: DailyAttendanceDetail = {
      day,
      dateStr,
      workUnits,
      statusType: status,
      otHours,
      otMultiplier: 1.5,
      location: getLocationForDay(workerCode, day, prev),
      note: prev?.note,
      updatedAt: new Date().toISOString(),
    };
    if (editingCell && editingCell.workerCode === workerCode && editingCell.day === day) {
      setCustomOtInput(otHours > 0 && ![0, 1, 2, 3, 4, 8].includes(otHours) ? String(otHours) : '');
    }
    applySingleDayCellUpdate(workerCode, day, nextDetail);
  };

  // Thay đổi giờ tăng ca (OT) của 1 ngày
  const handleSelectDayOtHours = (workerCode: string, day: number, dateStr: string, otHours: number) => {
    const baseMap = getCurrentDaysMapForWorker(workerCode);
    const prev = baseMap[day];
    const validOt = Math.max(0, Math.min(24, Number(otHours) || 0));
    const dateObj = new Date(currentYear, currentMonth - 1, day, 12, 0, 0);
    const isSunday = dateObj.getDay() === 0;

    // Nếu ngày Chủ Nhật chưa chấm công mà nhập OT -> mặc định Chỉ tăng ca Chủ Nhật (OT_ONLY)
    // Nếu ngày thường chưa chấm công mà nhập OT -> mặc định Đủ công (1.0)
    const statusType =
      prev?.statusType && prev.statusType !== 'ABSENT' && prev.statusType !== 'LEAVE'
        ? prev.statusType
        : validOt > 0
        ? isSunday
          ? 'OT_ONLY'
          : 'FULL'
        : undefined;
    const workUnits =
      statusType === 'OT_ONLY'
        ? 0
        : prev?.workUnits !== undefined && prev?.statusType !== 'ABSENT' && prev?.statusType !== 'LEAVE'
        ? prev.workUnits
        : statusType === 'FULL' || statusType === 'LATE'
        ? 1
        : statusType === 'HALF'
        ? 0.5
        : 0;

    if ((!statusType || statusType === 'OT_ONLY') && validOt === 0 && workUnits === 0) {
      applySingleDayCellUpdate(workerCode, day, null);
    } else {
      applySingleDayCellUpdate(workerCode, day, {
        day,
        dateStr,
        workUnits,
        statusType,
        otHours: validOt,
        otMultiplier: 1.5,
        location: getLocationForDay(workerCode, day, prev),
        note: prev?.note,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  // Chấm nhanh đủ công cả tháng (T2 -> T7) cho 1 nhân sự -> Trạng thái "Tham gia chấm công" và tự động nhảy lương
  const handleFillFullMonthForWorker = (workerCode: string) => {
    const nextMap: { [dayNumber: number]: DailyAttendanceDetail } = {};
    const prevMap = getCurrentDaysMapForWorker(workerCode);
    daysInMonthMeta.forEach((dm) => {
      if (!dm.isSunday) {
        nextMap[dm.day] = {
          day: dm.day,
          dateStr: dm.dateStr,
          workUnits: 1,
          statusType: 'FULL',
          otHours: prevMap[dm.day]?.otHours || 0,
          location: prevMap[dm.day]
            ? prevMap[dm.day].location
            : getDefaultLocationForNewDay(workerCode, dm.day),
          note: prevMap[dm.day]?.note,
          updatedAt: new Date().toISOString(),
        };
      }
    });
    applyWorkerDaysMapUpdate(workerCode, nextMap, true);
    setEditingCell(null);
    setToastMessage(
      `Đã bật "Tham gia chấm công" & chấm đủ công tháng ${currentMonth}/${currentYear} cho ${workerCode} — Bản Lương đã tự động nhảy lương!`
    );
  };

  // Xóa trắng toàn bộ ngày trong tháng của 1 nhân sự -> Trạng thái "Chưa chấm công" (0 đ)
  const handleClearMonthForWorker = (workerCode: string) => {
    if (attendanceGroup === 'PERMANENT') {
      let updatedSingleEmp: Employee | null = null;
      const updatedList = modifiedEmployees.map((emp) => {
        if (emp.code === workerCode) {
          const nextEmp = recomputeEmployeePayroll({
            ...emp,
            actualWorkDays: 0,
            overtimeHours: 0,
            paidLeaveDays: 0,
            unpaidLeaveDays: 0,
            selectedForAttendance: false,
            monthlyAttendance: {
              ...(emp.monthlyAttendance || {}),
              [monthKey]: {
                monthKey,
                month: currentMonth,
                year: currentYear,
                totalWorkDays: 0,
                totalOtHours: 0,
                days: {},
                lastSubmittedAt: new Date().toISOString(),
                submittedBy: 'MANUAL_USER' as any,
                __explicitClearMonth: true,
              } as any,
            },
          });
          updatedSingleEmp = nextEmp;
          return nextEmp;
        }
        return emp;
      });
      setModifiedEmployees(updatedList);
      if (updatedSingleEmp && onUpdateEmployee) {
        onUpdateEmployee(updatedSingleEmp);
      } else {
        onBatchUpdate(updatedList);
      }
    } else {
      let updatedSingleWorker: SeasonalWorker | null = null;
      const updatedList = modifiedSeasonal.map((w) => {
        if (w.code === workerCode) {
          const clearedFromHelper = updateWorkerMonthlyAttendance(
            w,
            currentYear,
            currentMonth,
            {},
            'MANUAL_USER'
          );
          const clearedMonthRec = clearedFromHelper.monthlyAttendance?.[monthKey];
          const clearedWithFlag: SeasonalWorker = clearedMonthRec
            ? {
                ...clearedFromHelper,
                monthlyAttendance: {
                  ...(clearedFromHelper.monthlyAttendance || {}),
                  [monthKey]: {
                    ...clearedMonthRec,
                    __explicitClearMonth: true,
                  } as any,
                },
              }
            : clearedFromHelper;
          const nextWorker = recomputeSeasonalWorkerPayroll(clearedWithFlag);
          updatedSingleWorker = nextWorker;
          return nextWorker;
        }
        return w;
      });
      setModifiedSeasonal(updatedList);
      if (updatedSingleWorker && onUpdateSeasonalWorker) {
        onUpdateSeasonalWorker(updatedSingleWorker);
      } else {
        onBatchUpdateSeasonal?.(updatedList);
      }
    }
    try {
      localStorage.setItem(
        `pncons_mobile_days_${workerCode}_${currentYear}_${currentMonth}`,
        JSON.stringify({})
      );
    } catch {}
    setEditingCell(null);
    setToastMessage(`Đã đặt về "Chưa chấm công" (0 công) tháng ${currentMonth}/${currentYear} của ${workerCode}!`);
  };
  rowActionsRef.current = { handleClearMonthForWorker, handleFillFullMonthForWorker };

  // Chấm nhanh toàn bộ nhân viên trong tháng hiện tại (T2 -> T7) để tất cả tham gia chấm công & nhảy lương
  const handleFillAllWorkersInMonth = () => {
    if (attendanceGroup === 'PERMANENT') {
      const updatedList = modifiedEmployees.map((emp) => {
        if ((emp.status || 'ACTIVE') !== 'ACTIVE') return emp;
        const nextMap: { [dayNumber: number]: DailyAttendanceDetail } = {};
        daysInMonthMeta.forEach((dm) => {
          if (!dm.isSunday) {
            nextMap[dm.day] = {
              day: dm.day,
              dateStr: dm.dateStr,
              workUnits: 1,
              statusType: 'FULL',
              otHours: emp.monthlyAttendance?.[monthKey]?.days?.[dm.day]?.otHours || 0,
              updatedAt: new Date().toISOString(),
            };
          }
        });
        const stampIso = new Date().toISOString();
        const totals = calculateRowTotalsFromDays(nextMap);
        return recomputeEmployeePayroll({
          ...emp,
          actualWorkDays: totals.totalCong,
          overtimeHours: totals.totalOT,
          paidLeaveDays: 0,
          unpaidLeaveDays: 0,
          selectedForAttendance: true,
          monthlyAttendance: {
            ...(emp.monthlyAttendance || {}),
            [monthKey]: {
              monthKey,
              month: currentMonth,
              year: currentYear,
              totalWorkDays: totals.totalCong,
              totalOtHours: totals.totalOT,
              days: nextMap,
              lastSubmittedAt: stampIso,
              submittedBy: 'MANUAL_USER',
            },
          },
        });
      });
      setModifiedEmployees(updatedList);
      onBatchUpdate(updatedList);
      setToastMessage(
        `Đã chấm đủ công tháng ${currentMonth}/${currentYear} cho toàn bộ ${activeEmployees.length} nhân viên — Nhấn "Lưu Data" để lưu!`
      );
    }
  };

  // Xuất file Excel Bảng Chấm Công Timeline
  const handleExportExcel = async () => {
    const XLSX = await loadXLSX();
    const rows: Record<string, any>[] = [];
    displayedSections.forEach((sec) => {
      sec.items.forEach((item) => {
        const rowObj: Record<string, any> = {
          'Phòng ban / Bộ phận': sec.groupName,
          'Mã NV': item.code,
          'Họ và tên': item.fullName,
        };
        daysInMonthMeta.forEach((dm) => {
          const dRec = item.daysMap[dm.day];
          let cellText = '-';
          if (dRec) {
            if (dRec.statusType === 'LEAVE') cellText = 'NP';
            else if (dRec.statusType === 'ABSENT') cellText = 'VM';
            else if (dRec.statusType === 'LATE') cellText = 'ĐM';
            else if (dRec.workUnits === 1) cellText = '1';
            else if (dRec.workUnits === 0.5) cellText = '0.5';
            if ((dRec.otHours || 0) > 0) {
              cellText += ` (+${dRec.otHours}h)`;
            }
          }
          rowObj[`${dm.day} (${dm.dayOfWeek})`] = cellText;
        });
        rowObj['Công'] = item.totals.totalCong;
        rowObj['VM'] = item.totals.totalVM;
        rowObj['ĐM'] = item.totals.totalDM;
        rowObj['NP'] = item.totals.totalNP;
        rowObj['Giờ TC'] = item.totals.totalOT;
        rows.push(rowObj);
      });
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Timeline_T${currentMonth}_${currentYear}`);
    XLSX.writeFile(
      wb,
      `Bang_Cham_Cong_Timeline_Thang_${currentMonth}_${currentYear}.xlsx`
    );
    setToastMessage('Đã tải file Excel Bảng Chấm Công Timeline thành công!');
  };

  // Danh sách nhân sự để truyền vào Modal tạo Link Chấm Công Di Động (hỗ trợ cả NV Chính Thức & Thời Vụ)
  const shareableWorkers: SeasonalWorker[] = useMemo(() => {
    if (attendanceGroup === 'PERMANENT') {
      return activeEmployees.map((e) => ({
        id: e.code || `PERM_${e.id}`,
        code: e.code,
        fullName: e.fullName,
        trade: e.title || 'Nhân viên chính thức',
        skillLevel: e.department || 'Chính thức',
        project: e.department || 'Văn phòng / Dự án',
        teamName: e.department || 'Phòng ban',
        teamLeader: '',
        phone: e.phone || '',
        idCard: e.idCard || '',
        bankAccount: e.bankAccount || '',
        bankName: e.bankName || '',
        paymentMethod: 'BANK',
        joinDate: e.joinDate || '',
        dailyRate:
          e.salaryType === 'DAILY'
            ? e.baseSalary
            : Math.round((e.baseSalary || 0) / (e.standardWorkDays || config.standardWorkDays || 26)),
        actualWorkDays: e.actualWorkDays || 0,
        salaryByDays: e.salaryByActualDays || 0,
        overtimeHours: e.overtimeHours || 0,
        overtimePay: e.overtimePay || 0,
        mealAllowance: e.mealAllowance || 0,
        travelSafetyAllowance: e.phoneTravelAllowance || 0,
        otherBonus: e.kpiBonus || 0,
        totalIncome: e.totalIncome || 0,
        hasTaxCommitment: true,
        personalIncomeTax: e.personalIncomeTax || 0,
        advancePayment: e.advancePayment || 0,
        totalDeductions: e.totalDeductions || 0,
        netSalary: e.netSalary || 0,
        status: 'ACTIVE',
        monthlyAttendance: e.monthlyAttendance,
        periodRecords: e.periodRecords,
        payrollCycleType: e.payrollCycleType || '1_MONTH',
        currentPeriodKey: e.currentPeriodKey,
      }));
    }
    return activeSeasonal.map((w) => ({
      ...w,
      id: w.code || `SEAS_${w.id}`,
    }));
  }, [activeEmployees, activeSeasonal, attendanceGroup, config.standardWorkDays]);

  const activeEditingDayDetail = useMemo(() => {
    if (!editingCell) return null;
    const map = getCurrentDaysMapForWorker(editingCell.workerCode);
    return map[editingCell.day] || null;
  }, [editingCell, groupedSections]);

  useEffect(() => {
    if (!editingCell) {
      setCustomOtInput('');
      return;
    }
    const map = getCurrentDaysMapForWorker(editingCell.workerCode);
    const curOt = map[editingCell.day]?.otHours || 0;
    setCustomOtInput(curOt > 0 && ![0, 1, 2, 3, 4, 8].includes(curOt) ? String(curOt) : '');
  }, [editingCell?.workerCode, editingCell?.day]);

  const editingSeasonalWorker =
    editingCell && attendanceGroup !== 'PERMANENT'
      ? modifiedSeasonal.find((w) => w.code === editingCell.workerCode)
      : undefined;

  // Số nhân viên Thời vụ theo từng chu kỳ lương (hiển thị trên nút lọc)
  const cycleCounts = useMemo(() => {
    const counts = { ALL: activeSeasonal.length, '1_WEEK': 0, '2_WEEKS': 0, '1_MONTH': 0 };
    activeSeasonal.forEach((w) => {
      const c = (w.payrollCycleType || '1_MONTH') as '1_WEEK' | '2_WEEKS' | '1_MONTH';
      if (c in counts) counts[c]++;
    });
    return counts;
  }, [activeSeasonal]);

  // Danh sách Tên Tổ Đội cho bộ lọc (danh sách tự đặt + tên còn gán trên thợ)
  const teamFilterOptions = useMemo(() => {
    const names = [...getSeasonalTeamNames(config)];
    activeSeasonal.forEach((w) => {
      if (w.teamName && !names.includes(w.teamName)) names.push(w.teamName);
    });
    return names;
  }, [config, activeSeasonal]);

  const participatingCount = useMemo(() => {
    let count = 0;
    groupedSections.forEach((sec) => {
      sec.items.forEach((item) => {
        if (item.isParticipating) count++;
      });
    });
    return count;
  }, [groupedSections]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
      {/* Thanh công cụ gọn nhẹ: Tìm kiếm nhân viên chấm công & Lọc theo Tháng / Năm */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Ô tìm kiếm + chọn Tháng / Năm đứng cạnh nhau (bỏ nút lọc chu kỳ lương cho gọn) */}
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          {/* Ô tìm kiếm nhanh nhân viên chấm công */}
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <DebouncedSearchInput
              type="text"
              value={searchTerm}
              onValueChange={setSearchTerm}
              placeholder="Tìm nhanh tên hoặc mã nhân viên chấm công..."
              className="w-full pl-9 pr-8 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 focus:border-[#0f3d64] rounded-lg text-xs font-medium text-slate-800 placeholder:text-slate-400 focus:outline-none transition"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                title="Xóa tìm kiếm"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Bộ lọc Tháng / Năm */}
          <div className="inline-flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 gap-1">
            <button
              type="button"
              onClick={() => {
                if (currentMonth === 1) onChangeMonthYear(12, currentYear - 1);
                else onChangeMonthYear(currentMonth - 1, currentYear);
              }}
              className="w-6 h-6 rounded hover:bg-white hover:shadow-2xs flex items-center justify-center text-slate-600 cursor-pointer transition"
              title="Tháng trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1 px-2 text-xs font-semibold text-slate-800">
              <span>tháng</span>
              <select
                value={currentMonth}
                onChange={(e) => onChangeMonthYear(Number(e.target.value), currentYear)}
                className="bg-transparent font-bold text-slate-900 focus:outline-none cursor-pointer"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {m < 10 ? `0${m}` : m}
                  </option>
                ))}
              </select>
              <span>năm</span>
              <select
                value={currentYear}
                onChange={(e) => onChangeMonthYear(currentMonth, Number(e.target.value))}
                className="bg-transparent font-bold text-slate-900 focus:outline-none cursor-pointer"
              >
                {getYearOptions(currentYear).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                if (currentMonth === 12) onChangeMonthYear(1, currentYear + 1);
                else onChangeMonthYear(currentMonth + 1, currentYear);
              }}
              className="w-6 h-6 rounded hover:bg-white hover:shadow-2xs flex items-center justify-center text-slate-600 cursor-pointer transition"
              title="Tháng sau"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Lọc theo Kỳ lương & Tên Tổ Đội (chỉ cho Nhân Viên Thời Vụ) */}
          {attendanceGroup !== 'PERMANENT' && (
            <>
              <select
                value={cycleFilter}
                onChange={(e) => setCycleFilter(e.target.value as any)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 cursor-pointer focus:outline-none focus:border-[#0f3d64]"
                title="Lọc theo kỳ lương"
              >
                <option value="ALL">Kỳ lương: Tất cả ({cycleCounts.ALL})</option>
                <option value="1_WEEK">Lương 1 Tuần ({cycleCounts['1_WEEK']})</option>
                <option value="2_WEEKS">Lương 2 Tuần ({cycleCounts['2_WEEKS']})</option>
                <option value="1_MONTH">Lương Tháng ({cycleCounts['1_MONTH']})</option>
              </select>
              <select
                value={teamFilter}
                onChange={(e) => setTeamFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-purple-50/60 border border-purple-200 rounded-lg text-xs font-semibold text-purple-900 cursor-pointer focus:outline-none focus:border-purple-500"
                title="Lọc theo tên tổ đội"
              >
                <option value="ALL">Tổ đội: Tất cả</option>
                {teamFilterOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value="__NONE__">Chưa xếp tổ đội</option>
              </select>
              <select
                value={filteredProject ? projectFilter : 'ALL'}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="max-w-[240px] px-2.5 py-1.5 bg-orange-50/60 border border-orange-200 rounded-lg text-xs font-semibold text-orange-900 cursor-pointer focus:outline-none focus:border-orange-500"
                title="Lọc theo dự án: hiện thợ có ít nhất 1 ngày chấm công ở dự án trong tháng"
                aria-label="Lọc theo dự án"
              >
                <option value="ALL">Dự án: Tất cả</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {getProjectOptionLabel(p.name, projects)}
                  </option>
                ))}
              </select>
            </>
          )}

        </div>

        {/* Nút Lưu Data thủ công cho Bản Chấm Công */}
        <div className="flex items-center gap-2">
          <AutoSaveBadge hasUnsavedChanges={hasUnsavedChanges} cloudSyncStatus={cloudSyncStatus} />

          {!isSupabaseConfigured() && onOpenSupabaseModal && (
            <button
              type="button"
              onClick={() => onOpenSupabaseModal()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 transition cursor-pointer"
              title="Cấu hình kết nối Supabase Cloud"
            >
              <Cloud className="w-3.5 h-3.5 text-sky-600" />
              <span className="hidden sm:inline">Kết nối Cloud</span>
            </button>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* BẢNG MA TRẬN TIMELINE CHẤM CÔNG THEO NGÀY (1 -> 30/31) */}
      {/* ===================================================================== */}
      <div
        ref={tableScrollRef}
        onScroll={handleTableScroll}
        className="border border-slate-200 rounded-xl overflow-x-auto max-h-[680px] shadow-2xs bg-white"
      >
        <table className="w-full border-collapse text-left select-none">
          <thead className="sticky top-0 z-30 bg-[#f8fafc] border-b border-slate-200 text-[11px]">
            <tr>
              {/* Cột Nhân sự cố định bên trái */}
              <th className="py-2.5 px-3 sticky left-0 z-40 bg-[#f8fafc] min-w-[235px] text-left font-bold text-slate-700 border-r border-slate-200/80">
                Nhân sự &amp; Trạng thái chấm công
              </th>

              {/* Các cột ngày 1 -> 30/31 */}
              {daysInMonthMeta.map((dm) => (
                <th
                  key={dm.day}
                  className={`py-1.5 px-0.5 text-center min-w-[32px] w-8 font-normal ${
                    dm.isToday ? 'bg-amber-100/80 ring-1 ring-amber-400' : ''
                  }`}
                  title={dm.isToday ? `Hôm nay: ${dm.dateStr}` : dm.dateStr}
                >
                  <div
                    className={`font-bold text-[11px] leading-tight ${
                      dm.isToday ? 'text-[#e85d2a] font-black underline' : 'text-slate-700'
                    }`}
                  >
                    {dm.day}
                  </div>
                  <div
                    className={`text-[10px] leading-tight mt-0.5 ${
                      dm.isToday
                        ? 'text-[#e85d2a] font-bold'
                        : dm.isWeekend
                        ? 'text-red-500 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    {dm.dayOfWeek}
                  </div>
                </th>
              ))}

              {/* 6 Cột Tổng Hợp Bên Phải: Công | VM | ĐM | NP | Giờ TC | Thực lĩnh (Bản Lương) */}
              <th className="py-2 px-1 text-center min-w-[44px]">
                <span className="inline-block w-full py-0.5 px-1.5 rounded bg-[#e85d2a] text-white font-bold text-[10px] shadow-2xs">
                  Công
                </span>
              </th>
              <th className="py-2 px-1 text-center min-w-[40px]">
                <span className="inline-block w-full py-0.5 px-1.5 rounded bg-[#e85d2a] text-white font-bold text-[10px] shadow-2xs">
                  VM
                </span>
              </th>
              <th className="py-2 px-1 text-center min-w-[40px]">
                <span className="inline-block w-full py-0.5 px-1.5 rounded bg-[#e85d2a] text-white font-bold text-[10px] shadow-2xs">
                  ĐM
                </span>
              </th>
              <th className="py-2 px-1 text-center min-w-[40px]">
                <span className="inline-block w-full py-0.5 px-1.5 rounded bg-[#e85d2a] text-white font-bold text-[10px] shadow-2xs">
                  NP
                </span>
              </th>
              <th className="py-2 px-1.5 text-center min-w-[52px]">
                <span className="inline-block w-full py-0.5 px-1.5 rounded bg-[#e85d2a] text-white font-bold text-[10px] shadow-2xs">
                  Giờ TC
                </span>
              </th>
              <th className="py-2 px-2 text-right min-w-[105px]">
                <span className="inline-block w-full py-0.5 px-1.5 rounded bg-[#0f3d64] text-white font-bold text-[10px] shadow-2xs text-center">
                  Lương (Bản Lương)
                </span>
              </th>
            </tr>
          </thead>

          <tbody ref={tbodyRef} className="divide-y divide-slate-100 text-xs">
            {filteredProject && flatTableEntries.entries.length === 0 && (
              <tr>
                <td colSpan={daysInMonthMeta.length + 7} className="py-8 px-3 text-slate-500 font-medium">
                  Không có nhân viên nào chấm công ở dự án {filteredProject.name} trong tháng {currentMonth}/{currentYear}.
                </td>
              </tr>
            )}
            {visibleRange.start > 0 && flatTableEntries.entries.length > 0 && (
              <tr aria-hidden="true" style={{ height: flatTableEntries.entries[visibleRange.start].top }}>
                <td colSpan={daysInMonthMeta.length + 7} className="p-0" />
              </tr>
            )}
            {flatTableEntries.entries.slice(visibleRange.start, visibleRange.end + 1).map((entry) =>
              entry.kind === 'header' ? (
                /* DÒNG TIÊU ĐỀ PHÒNG BAN / BỘ PHẬN */
                <tr key={entry.key} className="bg-white" data-att-header="1">
                  <td
                    colSpan={daysInMonthMeta.length + 7}
                    className="pt-4 pb-1.5 px-3 font-extrabold text-xs sm:text-sm text-slate-800 uppercase tracking-wide border-b-2 border-[#e86c3a]"
                  >
                    {entry.groupName}
                  </td>
                </tr>
              ) : (
                /* DÒNG NHÂN SỰ */
                <MemoAttendanceRow
                  key={entry.key}
                  worker={entry.worker}
                  wIdx={entry.wIdx}
                  days={daysInMonthMeta}
                  projects={projects}
                  selectedDay={editingCell?.workerCode === entry.worker.code ? editingCell.day : null}
                  render={renderAttendanceRow}
                />
              )
            )}
            {visibleRange.end < flatTableEntries.entries.length - 1 && (
              <tr
                aria-hidden="true"
                style={{
                  height:
                    flatTableEntries.total - flatTableEntries.entries[visibleRange.end + 1].top,
                }}
              >
                <td colSpan={daysInMonthMeta.length + 7} className="p-0" />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ===================================================================== */}
      {/* HỘP THOẠI NHỎ (MINI POPOVER MODAL) KHI BẤM VÀO 1 Ô NGÀY TRÊN TIMELINE */}
      {/* ===================================================================== */}
      {editingCell && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/30 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setEditingCell(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-sm p-4 space-y-3.5 animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div>
                <div className="text-xs font-extrabold text-slate-900">
                  {editingCell.workerName} ({editingCell.workerCode})
                </div>
                <div className="text-[11px] font-semibold text-[#e85d2a]">
                  Ngày {editingCell.dateStr} ({editingCell.dayOfWeek})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 1. Chọn trạng thái ngày công */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-600 block">
                1. Chấm công ngày {editingCell.day}/{currentMonth}:
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'FULL'
                    )
                  }
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    activeEditingDayDetail?.workUnits === 1 &&
                    activeEditingDayDetail?.statusType !== 'LATE'
                      ? 'bg-[#4caf50] text-white border-[#4caf50] shadow-xs'
                      : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  <span>Đủ công (1)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'HALF'
                    )
                  }
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    activeEditingDayDetail?.workUnits === 0.5
                      ? 'bg-[#4caf50] text-white border-[#4caf50] shadow-xs'
                      : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  }`}
                >
                  <span className="font-black">½</span>
                  <span>Nửa ca (0.5)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'ABSENT'
                    )
                  }
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    activeEditingDayDetail?.statusType === 'ABSENT'
                      ? 'bg-[#ef5350] text-white border-[#ef5350] shadow-xs'
                      : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                  }`}
                >
                  <X className="w-3.5 h-3.5 stroke-[3]" />
                  <span>Vắng (VM)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'LEAVE'
                    )
                  }
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    activeEditingDayDetail?.statusType === 'LEAVE'
                      ? 'bg-[#2196f3] text-white border-[#2196f3] shadow-xs'
                      : 'bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Nghỉ phép (NP)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'LATE'
                    )
                  }
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    activeEditingDayDetail?.statusType === 'LATE'
                      ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                      : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  <span>Đi muộn (ĐM)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'OT_ONLY'
                    )
                  }
                  className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    activeEditingDayDetail?.statusType === 'OT_ONLY'
                      ? 'bg-orange-500 text-white border-orange-500 shadow-xs'
                      : 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100'
                  }`}
                >
                  <span>Chỉ TC (CN)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleSelectDayStatus(
                      editingCell.workerCode,
                      editingCell.day,
                      editingCell.dateStr,
                      'NONE'
                    )
                  }
                  className="col-span-3 py-1.5 px-2 rounded-xl border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition"
                >
                  <span>Xóa trống ngày này (-)</span>
                </button>
              </div>
            </div>

            {/* 2. Chọn nhanh số giờ tăng ca (Giờ TC / OT) */}
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#f57c00]" />
                  <span>2. Giờ tăng ca (Giờ TC):</span>
                </label>
                <span className="text-xs font-extrabold text-[#f57c00]">
                  {activeEditingDayDetail?.otHours || 0} giờ
                </span>
              </div>

              <div className="grid grid-cols-6 gap-1">
                {[0, 1, 2, 3, 4, 8].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => {
                      setCustomOtInput('');
                      handleSelectDayOtHours(
                        editingCell.workerCode,
                        editingCell.day,
                        editingCell.dateStr,
                        h
                      );
                    }}
                    className={`py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${
                      (activeEditingDayDetail?.otHours || 0) === h
                        ? 'bg-[#f57c00] text-white border-[#f57c00] shadow-2xs'
                        : 'bg-orange-50/60 text-orange-800 border-orange-200 hover:bg-orange-100'
                    }`}
                  >
                    {h}h
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  Nhập số khác:
                </span>
                <div className="relative flex-1">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={customOtInput}
                    onChange={(e) => {
                      const raw = e.target.value.replace(',', '.');
                      if (!/^\d*\.?\d*$/.test(raw)) return;
                      setCustomOtInput(raw);
                      if (raw === '') {
                        handleSelectDayOtHours(
                          editingCell.workerCode,
                          editingCell.day,
                          editingCell.dateStr,
                          0
                        );
                        return;
                      }
                      if (raw.endsWith('.')) return;
                      const parsed = Math.min(
                        24,
                        Math.max(0, Math.round(parseFloat(raw) * 100) / 100)
                      );
                      if (!Number.isNaN(parsed)) {
                        handleSelectDayOtHours(
                          editingCell.workerCode,
                          editingCell.day,
                          editingCell.dateStr,
                          parsed
                        );
                        if (parseFloat(raw) > 24) {
                          setCustomOtInput('24');
                        }
                      }
                    }}
                    onBlur={() => {
                      const normalized = customOtInput.replace(',', '.').trim();
                      if (!normalized || normalized === '.') {
                        setCustomOtInput('');
                        if (normalized === '.') {
                          handleSelectDayOtHours(
                            editingCell.workerCode,
                            editingCell.day,
                            editingCell.dateStr,
                            0
                          );
                        }
                        return;
                      }
                      const parsed = Math.min(
                        24,
                        Math.max(0, Math.round(parseFloat(normalized) * 100) / 100)
                      );
                      if (!Number.isNaN(parsed)) {
                        handleSelectDayOtHours(
                          editingCell.workerCode,
                          editingCell.day,
                          editingCell.dateStr,
                          parsed
                        );
                        setCustomOtInput(
                          parsed > 0 && ![0, 1, 2, 3, 4, 8].includes(parsed)
                            ? String(parsed)
                            : ''
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const normalized = customOtInput.replace(',', '.').trim();
                        if (normalized && normalized !== '.') {
                          const parsed = Math.min(
                            24,
                            Math.max(0, Math.round(parseFloat(normalized) * 100) / 100)
                          );
                          if (!Number.isNaN(parsed)) {
                            handleSelectDayOtHours(
                              editingCell.workerCode,
                              editingCell.day,
                              editingCell.dateStr,
                              parsed
                            );
                          }
                        }
                        setEditingCell(null);
                      }
                    }}
                    placeholder="VD: 1.5, 2.5, 3.5, 5, 6..."
                    className={`w-full py-1.5 pl-2.5 pr-9 rounded-lg text-xs font-extrabold border outline-none transition ${
                      (activeEditingDayDetail?.otHours || 0) > 0 &&
                      ![0, 1, 2, 3, 4, 8].includes(activeEditingDayDetail?.otHours || 0)
                        ? 'bg-orange-50 text-[#e65100] border-[#f57c00] ring-1 ring-[#f57c00]/30'
                        : 'bg-slate-50/80 text-slate-800 border-slate-200 focus:bg-white focus:border-[#f57c00] focus:ring-1 focus:ring-[#f57c00]/30'
                    } placeholder:font-normal placeholder:text-slate-400`}
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400 pointer-events-none">
                    giờ
                  </span>
                </div>
              </div>
            </div>

            {/* 3. Dự án của ngày công (chỉ thợ thời vụ; hệ Tổ Đội đã chọn dự án ở từng đợt chi) */}
            {editingSeasonalWorker && editingSeasonalWorker.payrollCycleType !== 'TEAM' && (
              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <label
                  htmlFor="attendance-day-project"
                  className="text-[11px] font-bold text-slate-600 block"
                >
                  3. Dự án làm trong ngày:
                </label>
                <select
                  id="attendance-day-project"
                  value={
                    getDayProject(
                      activeEditingDayDetail || {
                        location: getLocationForDay(editingCell.workerCode, editingCell.day, undefined),
                      },
                      editingCell.dateStr,
                      editingSeasonalWorker.project,
                      projects
                    )?.name || ''
                  }
                  onChange={(e) =>
                    handleSelectDayProject(editingCell.workerCode, editingCell.day, e.target.value)
                  }
                  className="w-full py-2 px-2.5 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-800 focus:outline-none focus:ring-1 focus:ring-sky-500 cursor-pointer"
                >
                  {/* Chỉ hiện khi không xác định được dự án của ngày này */}
                  <option value="" hidden>
                    -Chọn dự án-
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.name}>
                      {getProjectOptionLabel(p.name, projects)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 4. Thao tác nhanh cho cả dòng nhân sự này */}
            <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleFillFullMonthForWorker(editingCell.workerCode)}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition"
              >
                <Zap className="w-3.5 h-3.5 text-emerald-600" />
                <span>Chấm đủ tháng (T2-T7)</span>
              </button>

              <button
                type="button"
                onClick={() => handleClearMonthForWorker(editingCell.workerCode)}
                className="py-1.5 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Xóa dòng</span>
              </button>

              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="py-1.5 px-3 rounded-lg bg-[#0f3d64] hover:bg-sky-900 text-white text-[11px] font-bold cursor-pointer transition"
              >
                Xong
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Chia sẻ Link & QR Chấm Công Di Động */}
      <MobileAttendanceShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        workers={shareableWorkers}
        config={config}
        selectedWorkerId={shareModalTargetId}
        onOpenMobileView={onOpenMobileView}
        onEnsureSaved={hasUnsavedChanges && onSaveData ? onSaveData : undefined}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-2xl border border-slate-700 text-xs font-bold flex items-center gap-2.5 animate-in slide-in-from-bottom duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="ml-2 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
