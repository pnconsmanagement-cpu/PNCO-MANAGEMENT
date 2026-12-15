import React, { useState, useEffect, useMemo } from 'react';
import { getYearOptions } from '../utils/payrollCalculator';
import {
  X,
  Save,
  User,
  HardHat,
  DollarSign,
  Building,
  CalendarCheck,
  Clock,
  Zap,
  RotateCcw,
  Sparkles,
  Printer,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Check,
  CheckCircle2,
  CreditCard,
  Trash2,
  AlertTriangle,
  Layers,
} from 'lucide-react';
import {
  SeasonalWorker,
  WeeklyDayAttendance,
  CompanyConfig,
  SeasonalCycleType,
  PayrollPeriodOption,
  Project,
} from '../types';
import {
  recomputeSeasonalWorkerPayroll,
  getPayrollPeriods,
  getWorkerForPeriod,
  recordWorkerPeriod,
  createTimesheetForPeriod,
  createEmptyTimesheetForPeriod,
  getTeamWorkerVouchersForMonth,
  archiveTeamVouchersInPeriodRecords,
  getAllArchivedTeamVouchersSummary,
  getMonthlyDayDetailForDate,
  resolveDateInPeriod,
} from '../data/mockSeasonalWorkers';
import { initialProjects } from '../data/mockProjectsAndTeams';
import { formatNumberOnly } from '../utils/numberToVietnameseWords';
import { printSeasonalWorkerReceipt } from '../utils/printPayrollReceipt';
import {
  SEASONAL_TRADE_CATEGORIES,
  skillLevelForTradeCategory,
  getSeasonalTeamNames,
} from '../utils/seasonalTeams';


interface SeasonalWorkerModalProps {
  isOpen: boolean;
  worker: SeasonalWorker | null; // null for creating new
  config?: CompanyConfig;
  projects?: Project[];
  existingTrades?: string[];
  teamNames?: string[]; // Danh sách Tên Tổ Đội do người dùng tự đặt
  onAddTeamName?: (name: string) => void; // Thêm tổ đội mới vào danh sách chung
  onClose: () => void;
  onSave: (worker: SeasonalWorker) => void;
  onDelete?: (id: string) => void;
  existingCodes: string[];
  initialPeriod?: PayrollPeriodOption;
}

const MONTHS_LIST = [
  { value: 1, label: 'Tháng 01' },
  { value: 2, label: 'Tháng 02' },
  { value: 3, label: 'Tháng 03' },
  { value: 4, label: 'Tháng 04' },
  { value: 5, label: 'Tháng 05' },
  { value: 6, label: 'Tháng 06' },
  { value: 7, label: 'Tháng 07' },
  { value: 8, label: 'Tháng 08' },
  { value: 9, label: 'Tháng 09' },
  { value: 10, label: 'Tháng 10' },
  { value: 11, label: 'Tháng 11' },
  { value: 12, label: 'Tháng 12' },
];



const getNextWorkerCode = (existingCodes: string[]): string => {
  let maxNum = 0;
  for (const c of existingCodes) {
    const match = c?.match(/PNC-TV(\d+)/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }
  const nextNum = maxNum > 0 ? maxNum + 1 : existingCodes.length + 1;
  return `PNC-TV${String(nextNum).padStart(2, '0')}`;
};

const DEFAULT_CONFIG: CompanyConfig = {
  name: 'CÔNG TY TNHH XÂY DỰNG- CƠ ĐIỆN PHÚC NGUYÊN',
  taxCode: '0314890123',
  address: 'Số 45 Đường D9, P. Tây Thạnh, Q. Tân Phú, TP. Hồ Chí Minh',
  phone: '028 3816 5588',
  period: 'Kỳ lương tháng 09 năm 2026',
  periodCode: '09/2026',
  month: 9,
  year: 2026,
  paymentDate: '05/10/2026',
  standardWorkDays: 26,
  formNumber: 'Mẫu số 02-LĐTL',
};

export const SeasonalWorkerModal: React.FC<SeasonalWorkerModalProps> = ({
  isOpen,
  worker,
  config = DEFAULT_CONFIG,
  projects: propProjects,
  existingTrades = [],
  teamNames: propTeamNames,
  onAddTeamName,
  onClose,
  onSave,
  onDelete,
  existingCodes,
  initialPeriod,
}) => {
  const isEditing = !!worker;
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isCustomTradeInput, setIsCustomTradeInput] = useState(false);
  const [isCustomProjectInput, setIsCustomProjectInput] = useState(false);
  const [isAddingTeam, setIsAddingTeam] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');

  // Danh sách Dự án / Công trình tham chiếu trực tiếp từ Bản Dự Án (Tab 3)
  const availableProjects = useMemo<Project[]>(() => {
    if (propProjects && propProjects.length > 0) return propProjects;
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('payroll_projects');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch {}
    }
    return initialProjects;
  }, [propProjects, isOpen]);

  // Phân loại Nghề nghiệp chuẩn: Thợ Cơ Khí, Phụ Cơ Khí, Thợ Điện, Phụ Điện
  const availableTrades = useMemo<string[]>(() => [...SEASONAL_TRADE_CATEGORIES], []);

  // Danh sách Tên Tổ Đội (người dùng tự đặt tên, dùng chung mọi máy)
  const availableTeamNames = useMemo<string[]>(
    () => (propTeamNames ? propTeamNames : getSeasonalTeamNames(config)),
    [propTeamNames, config]
  );

  // Chế độ chấm công: 'WEEKLY_SHEET' (Lồng bảng chấm công) hoặc 'MANUAL' (Nhập số trực tiếp)
  const [attendanceMode, setAttendanceMode] = useState<'WEEKLY_SHEET' | 'MANUAL'>('WEEKLY_SHEET');

  // Tháng và Năm chấm công được chọn
  const [attendanceYear, setAttendanceYear] = useState<number>(
    initialPeriod
      ? parseInt(initialPeriod.periodKey.split('-')[0], 10)
      : worker?.attendanceYear || config.year || 2026
  );
  const [attendanceMonth, setAttendanceMonth] = useState<number>(
    initialPeriod
      ? parseInt(initialPeriod.periodKey.split('-')[1].split('_')[0], 10)
      : worker?.attendanceMonth || config.month || 9
  );

  // Chu kỳ chấm lương: 1 tuần hoặc 2 tuần
  const [cycleType, setCycleType] = useState<SeasonalCycleType>(() => {
    if (initialPeriod) return initialPeriod.cycleType;
    if (worker?.payrollCycleType) return worker.payrollCycleType;
    return '1_WEEK';
  });

  // Danh sách các kỳ thanh toán động theo Tháng, Năm và Chu kỳ
  const payrollPeriods = useMemo(() => {
    return getPayrollPeriods(attendanceYear, attendanceMonth, cycleType);
  }, [attendanceYear, attendanceMonth, cycleType]);

  // ID kỳ đang chọn
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(() => {
    if (initialPeriod) return initialPeriod.id;
    if (worker?.currentWeekId) return worker.currentWeekId;
    return cycleType === '1_WEEK' ? 'W2' : 'BI1';
  });

  // Kỳ đang hoạt động
  const activePeriod = useMemo(() => {
    return payrollPeriods.find((p) => p.id === selectedPeriodId) || payrollPeriods[0];
  }, [payrollPeriods, selectedPeriodId]);

  // Bảng chấm công ngày
  const [timesheet, setTimesheet] = useState<WeeklyDayAttendance[]>(() => {
    if (worker) {
      const activeWorkerState = getWorkerForPeriod(worker, activePeriod);
      return activeWorkerState.weeklyTimesheet || createEmptyTimesheetForPeriod(activePeriod);
    }
    return createEmptyTimesheetForPeriod(activePeriod);
  });

  // Form state
  const [form, setForm] = useState<SeasonalWorker>(() => {
    if (worker) {
      return getWorkerForPeriod(worker, activePeriod);
    }
    const defaultSheet = createEmptyTimesheetForPeriod(activePeriod);
    const defaultProj =
      availableProjects.find((p) => p.status === 'IN_PROGRESS') || availableProjects[0];
    return recomputeSeasonalWorkerPayroll({
      id: String(Date.now()),
      code: `PNC-TV${String(existingCodes.length + 1).padStart(2, '0')}`,
      fullName: '',
      trade: '',
      skillLevel: 'Thợ chính',
      project: defaultProj?.name || 'Dự án Vinhomes Grand Park',
      teamName: '',
      teamLeader: defaultProj?.managerName || 'KS. Trần Văn Minh',
      phone: '',
      idCard: '',
      bankAccount: '',
      bankName: 'Vietcombank',
      paymentMethod: 'BANK',
      joinDate: new Date().toLocaleDateString('vi-VN'),
      dailyRate: 0,
      actualWorkDays: 0,
      salaryByDays: 0,
      overtimeHours: 0,
      overtimePay: 0,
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
      notes: '',
      attendanceMonth: 9,
      attendanceYear: 2026,
      currentWeekId: activePeriod.id,
      currentWeekLabel: activePeriod.label,
      payrollCycleType: activePeriod.cycleType,
      weeklyTimesheet: defaultSheet,
    });
  });

  // Bộ đệm nhập số ngày công và giờ OT để gõ mượt mà, không bị snap về 0 khi xóa
  const [rawWorkDays, setRawWorkDays] = useState<string | null>(null);
  const [rawOT, setRawOT] = useState<string | null>(null);

  // Khi modal mở hoặc worker thay đổi, đồng bộ lại state
  useEffect(() => {
    if (isOpen) {
      setRawWorkDays(null);
      setRawOT(null);
      setIsCustomTradeInput(false);
      setIsCustomProjectInput(false);
      const activeCycle: SeasonalCycleType = worker
        ? (worker.payrollCycleType || initialPeriod?.cycleType || '1_MONTH')
        : (initialPeriod?.cycleType || '1_MONTH');
      setCycleType(activeCycle);

      const yr = initialPeriod
        ? parseInt(initialPeriod.periodKey.split('-')[0], 10)
        : worker?.attendanceYear || config.year || 2026;
      const mo = initialPeriod
        ? parseInt(initialPeriod.periodKey.split('-')[1].split('_')[0], 10)
        : worker?.attendanceMonth || config.month || 9;
      setAttendanceYear(yr);
      setAttendanceMonth(mo);

      const periods = getPayrollPeriods(yr, mo, activeCycle);
      let targetPeriodId =
        initialPeriod?.cycleType === activeCycle
          ? initialPeriod.id
          : worker?.payrollCycleType === activeCycle && worker?.currentWeekId
          ? worker.currentWeekId
          : periods[0]?.id || (activeCycle === '1_MONTH' ? 'M1' : activeCycle === '2_WEEKS' ? 'BI1' : 'W1');

      if (worker && activeCycle !== 'TEAM' && activeCycle !== '1_MONTH') {
        const initPeriodCandidate = periods.find((p) => p.id === targetPeriodId) || periods[0];
        const initCandidateState = getWorkerForPeriod(
          { ...worker, payrollCycleType: activeCycle },
          initPeriodCandidate
        );
        if ((initCandidateState.actualWorkDays || 0) === 0 && (initCandidateState.overtimeHours || 0) === 0) {
          const firstRecordedPeriod = periods.find((p) => {
            const st = getWorkerForPeriod({ ...worker, payrollCycleType: activeCycle }, p);
            return (st.actualWorkDays || 0) > 0 || (st.overtimeHours || 0) > 0;
          });
          if (firstRecordedPeriod) {
            targetPeriodId = firstRecordedPeriod.id;
          }
        }
      }

      setSelectedPeriodId(targetPeriodId);

      const curPeriod = periods.find((p) => p.id === targetPeriodId) || periods[0];

      if (worker) {
        const workerForThisPeriod = getWorkerForPeriod(
          { ...worker, payrollCycleType: activeCycle },
          curPeriod
        );
        setForm({ ...workerForThisPeriod, payrollCycleType: activeCycle });
        setTimesheet(workerForThisPeriod.weeklyTimesheet || createEmptyTimesheetForPeriod(curPeriod));
      } else {
        const defaultSheet = createEmptyTimesheetForPeriod(curPeriod);
        const defaultProj =
          availableProjects.find((p) => p.status === 'IN_PROGRESS') || availableProjects[0];
        setTimesheet(defaultSheet);
        setForm(
          recomputeSeasonalWorkerPayroll({
            id: `SW_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            code: getNextWorkerCode(existingCodes),
            fullName: '',
            trade: '',
            skillLevel: 'Thợ chính',
            project: defaultProj?.name || 'Dự án Vinhomes Grand Park',
            teamName: '',
            teamLeader: defaultProj?.managerName || 'KS. Trần Văn Minh',
            phone: '',
            idCard: '',
            bankAccount: '',
            bankName: 'Vietcombank',
            paymentMethod: 'BANK',
            joinDate: new Date().toLocaleDateString('vi-VN'),
            dailyRate: 0,
            actualWorkDays: 0,
            salaryByDays: 0,
            overtimeHours: 0,
            overtimePay: 0,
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
            notes: '',
            attendanceMonth: mo,
            attendanceYear: yr,
            currentWeekId: curPeriod.id,
            currentWeekLabel: curPeriod.label,
            payrollCycleType: activeCycle,
            weeklyTimesheet: defaultSheet,
          })
        );
      }
    }
  }, [worker?.id, isOpen]);

  // Danh sách các kỳ lương Tổ Đội đã lập của công nhân này trong tháng đang xem (mỗi tuần/kỳ có thể nhận mức khác nhau)
  const teamVouchersInSelectedMonth = useMemo(() => {
    if (cycleType !== 'TEAM') return [];
    const mergedSource: SeasonalWorker = {
      ...(worker || form),
      ...form,
      periodRecords: {
        ...(worker?.periodRecords || {}),
        ...(form.periodRecords || {}),
      },
    };
    return getTeamWorkerVouchersForMonth(mergedSource, attendanceMonth, attendanceYear);
  }, [cycleType, worker, form, attendanceMonth, attendanceYear]);

  const teamMonthSummary = useMemo(() => {
    let totalSalary = 0;
    let totalBonus = 0;
    let totalIncome = 0;
    let totalTax = 0;
    let totalAdvance = 0;
    let totalDeductions = 0;
    let totalNet = 0;
    teamVouchersInSelectedMonth.forEach((v) => {
      const sal = Math.max(0, Math.round(Number(v.salaryByDays || 0)));
      const bon = Math.max(0, Math.round(Number(v.otherBonus || 0)));
      const inc = sal + bon;
      const tax = !form.hasTaxCommitment && inc >= 2000000 ? Math.round(inc * 0.1) : 0;
      const adv = Math.max(0, Math.round(Number(v.advancePayment || 0)));
      const ded = tax + adv;
      const net = Math.max(0, inc - ded);
      totalSalary += sal;
      totalBonus += bon;
      totalIncome += inc;
      totalTax += tax;
      totalAdvance += adv;
      totalDeductions += ded;
      totalNet += net;
    });
    return {
      count: teamVouchersInSelectedMonth.length,
      totalSalary,
      totalBonus,
      totalIncome,
      totalTax,
      totalAdvance,
      totalDeductions,
      totalNet,
    };
  }, [teamVouchersInSelectedMonth, form.hasTaxCommitment]);

  if (!isOpen) return null;

  // Cập nhật trường chung và tính toán tức thời
  const updateField = (field: keyof SeasonalWorker, val: any) => {
    setForm((prev) => {
      const updated = { ...prev, [field]: val };
      return recomputeSeasonalWorkerPayroll(updated);
    });
  };

  // Đồng bộ bảng chấm công với ngày công và OT
  const syncTimesheetToForm = (newTimesheet: WeeklyDayAttendance[]) => {
    const totalDays = newTimesheet.reduce((sum, d) => sum + (d.workUnits || 0), 0);
    const totalOT = newTimesheet.reduce((sum, d) => sum + (d.otHours || 0), 0);

    setTimesheet(newTimesheet);
    setForm((prev) => {
      const updated: SeasonalWorker = {
        ...prev,
        actualWorkDays: totalDays,
        overtimeHours: totalOT,
        weeklyTimesheet: newTimesheet,
      };
      return recomputeSeasonalWorkerPayroll(updated);
    });
  };

  // Đổi Chu kỳ: 1 tuần vs 2 tuần vs Lương Tháng vs Tổ Đội (tự động bảo lưu 100% lịch sử Lương Tổ Đội trong kho YYYY-MM_TEAM)
  const handleCycleChange = (newCycle: SeasonalCycleType) => {
    const prevCycle = cycleType;
    if (newCycle === prevCycle) return;

    setCycleType(newCycle);
    if (newCycle === 'TEAM') {
      setAttendanceMode('MANUAL');
    }
    const newPeriods = getPayrollPeriods(attendanceYear, attendanceMonth, newCycle);
    const firstPeriod = newPeriods[0];
    setSelectedPeriodId(firstPeriod.id);

    // Luôn bảo lưu toàn bộ lịch sử kỳ lương Tổ Đội (teamVouchers) vào kho riêng YYYY-MM_TEAM trước khi chuyển đổi chu kỳ
    const archivedRecords = archiveTeamVouchersInPeriodRecords(
      {
        ...(worker?.periodRecords || {}),
        ...(form.periodRecords || {}),
      },
      form
    );

    // TRƯỜNG HỢP 1: Chuyển TỪ TỔ ĐỘI -> Lương 1 Tuần / 2 Tuần / Lương Tháng
    // Tuyệt đối KHÔNG gọi recordWorkerPeriod đè lên kỳ Tổ Đội cũ và không mang actualWorkDays = 1 của Tổ Đội sang kỳ mới!
    if (prevCycle === 'TEAM' && newCycle !== 'TEAM') {
      const preparedWorker: SeasonalWorker = {
        ...form,
        payrollCycleType: newCycle,
        dailyRate: form.dailyRate > 0 ? form.dailyRate : 0,
        periodRecords: archivedRecords,
      };
      const newPeriodState = getWorkerForPeriod(preparedWorker, firstPeriod);
      const hasExistingNonTeamWork =
        (newPeriodState.actualWorkDays || 0) > 0 || (newPeriodState.overtimeHours || 0) > 0;
      const safeRate =
        newPeriodState.dailyRate > 0 ? newPeriodState.dailyRate : form.dailyRate > 0 ? form.dailyRate : 0;

      setForm(
        recomputeSeasonalWorkerPayroll({
          ...newPeriodState,
          payrollCycleType: newCycle,
          dailyRate: safeRate,
          actualWorkDays: hasExistingNonTeamWork ? newPeriodState.actualWorkDays : 0,
          overtimeHours: hasExistingNonTeamWork ? newPeriodState.overtimeHours : 0,
          salaryByDays: hasExistingNonTeamWork ? newPeriodState.salaryByDays : 0,
          mealAllowance: hasExistingNonTeamWork ? newPeriodState.mealAllowance : 0,
          travelSafetyAllowance: hasExistingNonTeamWork ? newPeriodState.travelSafetyAllowance : 0,
          otherBonus: hasExistingNonTeamWork ? newPeriodState.otherBonus : 0,
          advancePayment: hasExistingNonTeamWork ? newPeriodState.advancePayment : 0,
          periodRecords: archivedRecords,
        })
      );
      setTimesheet(
        hasExistingNonTeamWork && newPeriodState.weeklyTimesheet
          ? newPeriodState.weeklyTimesheet
          : createEmptyTimesheetForPeriod(firstPeriod)
      );
      return;
    }

    // TRƯỜNG HỢP 2: Chuyển TỪ Lương Tuần / 2 Tuần / Tháng -> TỔ ĐỘI
    // Lưu giữ nguyên bản ghi chấm công của chu kỳ cũ trước khi chuyển sang chế độ Tổ Đội (dailyRate = 0)
    if (prevCycle !== 'TEAM' && newCycle === 'TEAM') {
      const workerWithSavedPrev = recordWorkerPeriod(
        { ...form, payrollCycleType: prevCycle, periodRecords: archivedRecords },
        activePeriod,
        {
          payrollCycleType: prevCycle,
          project: form.project,
          dailyRate: form.dailyRate,
          actualWorkDays: form.actualWorkDays,
          overtimeHours: form.overtimeHours,
          weeklyTimesheet: timesheet,
          mealAllowance: form.mealAllowance,
          travelSafetyAllowance: form.travelSafetyAllowance,
          otherBonus: form.otherBonus,
          advancePayment: form.advancePayment,
          selectedForAttendance: form.selectedForAttendance,
        }
      );
      const teamState = getWorkerForPeriod(
        {
          ...workerWithSavedPrev,
          payrollCycleType: 'TEAM',
          dailyRate: 0,
          periodRecords: archiveTeamVouchersInPeriodRecords(workerWithSavedPrev.periodRecords, workerWithSavedPrev),
        },
        firstPeriod
      );
      setForm(
        recomputeSeasonalWorkerPayroll({
          ...teamState,
          dailyRate: 0,
          payrollCycleType: 'TEAM',
        })
      );
      setTimesheet(teamState.weeklyTimesheet || createEmptyTimesheetForPeriod(firstPeriod));
      return;
    }

    // TRƯỜNG HỢP 3: Chuyển đổi giữa Lương 1 Tuần <-> 2 Tuần <-> Lương Tháng (vẫn bảo lưu mọi kho *_TEAM)
    const workerWithSavedCurrent = recordWorkerPeriod(
      { ...form, payrollCycleType: newCycle, periodRecords: archivedRecords },
      activePeriod,
      {
        payrollCycleType: newCycle,
        project: form.project,
        dailyRate: form.dailyRate,
        actualWorkDays: form.actualWorkDays,
        overtimeHours: form.overtimeHours,
        weeklyTimesheet: timesheet,
        mealAllowance: form.mealAllowance,
        travelSafetyAllowance: form.travelSafetyAllowance,
        otherBonus: form.otherBonus,
        advancePayment: form.advancePayment,
        selectedForAttendance: form.selectedForAttendance,
      }
    );

    const newPeriodState = getWorkerForPeriod(workerWithSavedCurrent, firstPeriod);
    setForm(
      recomputeSeasonalWorkerPayroll({
        ...newPeriodState,
        dailyRate: newPeriodState.dailyRate || form.dailyRate,
        payrollCycleType: newCycle,
      })
    );
    setTimesheet(newPeriodState.weeklyTimesheet || createEmptyTimesheetForPeriod(firstPeriod));
  };

  // Thay đổi Kỳ thanh toán (Tuần hoặc Đợt 2 tuần)
  const handlePeriodChange = (newPeriodId: string) => {
    setSelectedPeriodId(newPeriodId);
    const targetPeriod = payrollPeriods.find((p) => p.id === newPeriodId) || payrollPeriods[0];

    // Lưu lại kỳ hiện tại trước khi chuyển sang kỳ mới
    const workerWithSavedCurrent = recordWorkerPeriod(
      { ...form, payrollCycleType: cycleType },
      activePeriod,
      {
        payrollCycleType: cycleType,
        dailyRate: form.dailyRate,
        actualWorkDays: form.actualWorkDays,
        overtimeHours: form.overtimeHours,
        weeklyTimesheet: timesheet,
        mealAllowance: form.mealAllowance,
        travelSafetyAllowance: form.travelSafetyAllowance,
        otherBonus: form.otherBonus,
        advancePayment: form.advancePayment,
      }
    );

    // Lấy trạng thái của kỳ mới (nếu chưa có thì MẶC ĐỊNH 0 CÔNG để người dùng chấm lại từ đầu)
    const newPeriodState = getWorkerForPeriod(workerWithSavedCurrent, targetPeriod);
    setForm(
      recomputeSeasonalWorkerPayroll({
        ...newPeriodState,
        dailyRate: form.dailyRate,
        payrollCycleType: cycleType,
      })
    );
    setTimesheet(newPeriodState.weeklyTimesheet || createEmptyTimesheetForPeriod(targetPeriod));
  };

  // Thay đổi Tháng chấm công
  const handleMonthChange = (newMonth: number) => {
    setAttendanceMonth(newMonth);
    const newPeriods = getPayrollPeriods(attendanceYear, newMonth, cycleType);
    const newPeriod = newPeriods.find((p) => p.id === selectedPeriodId) || newPeriods[0];
    setSelectedPeriodId(newPeriod.id);

    if (cycleType === 'TEAM') {
      const nextState = getWorkerForPeriod({ ...form, payrollCycleType: 'TEAM', dailyRate: 0 }, newPeriod);
      setForm({
        ...nextState,
        dailyRate: 0,
        hasTaxCommitment: form.hasTaxCommitment,
        payrollCycleType: 'TEAM',
      });
      return;
    }

    const workerWithSaved = recordWorkerPeriod(form, activePeriod, {
      dailyRate: form.dailyRate,
      actualWorkDays: form.actualWorkDays,
      overtimeHours: form.overtimeHours,
      weeklyTimesheet: timesheet,
      mealAllowance: form.mealAllowance,
      travelSafetyAllowance: form.travelSafetyAllowance,
      otherBonus: form.otherBonus,
      advancePayment: form.advancePayment,
    });
    const nextState = getWorkerForPeriod(workerWithSaved, newPeriod);
    setForm(
      recomputeSeasonalWorkerPayroll({
        ...nextState,
        dailyRate: form.dailyRate,
      })
    );
    setTimesheet(nextState.weeklyTimesheet || createEmptyTimesheetForPeriod(newPeriod));
  };

  // Thay đổi Năm chấm công
  const handleYearChange = (newYear: number) => {
    setAttendanceYear(newYear);
    const newPeriods = getPayrollPeriods(newYear, attendanceMonth, cycleType);
    const newPeriod = newPeriods.find((p) => p.id === selectedPeriodId) || newPeriods[0];
    setSelectedPeriodId(newPeriod.id);

    if (cycleType === 'TEAM') {
      const nextState = getWorkerForPeriod({ ...form, payrollCycleType: 'TEAM', dailyRate: 0 }, newPeriod);
      setForm({
        ...nextState,
        dailyRate: 0,
        hasTaxCommitment: form.hasTaxCommitment,
        payrollCycleType: 'TEAM',
      });
      return;
    }

    const workerWithSaved = recordWorkerPeriod(form, activePeriod, {
      dailyRate: form.dailyRate,
      actualWorkDays: form.actualWorkDays,
      overtimeHours: form.overtimeHours,
      weeklyTimesheet: timesheet,
      mealAllowance: form.mealAllowance,
      travelSafetyAllowance: form.travelSafetyAllowance,
      otherBonus: form.otherBonus,
      advancePayment: form.advancePayment,
    });
    const nextState = getWorkerForPeriod(workerWithSaved, newPeriod);
    setForm(
      recomputeSeasonalWorkerPayroll({
        ...nextState,
        dailyRate: form.dailyRate,
      })
    );
    setTimesheet(nextState.weeklyTimesheet || createEmptyTimesheetForPeriod(newPeriod));
  };

  // Điều hướng chuyển tháng nhanh (< / >)
  const handleStepMonth = (direction: 'PREV' | 'NEXT') => {
    let nextM = direction === 'PREV' ? attendanceMonth - 1 : attendanceMonth + 1;
    let nextY = attendanceYear;
    if (nextM < 1) {
      nextM = 12;
      nextY -= 1;
    } else if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    setAttendanceYear(nextY);
    handleMonthChange(nextM);
  };

  // Thay đổi số công của 1 ngày (1.0, 0.5, 0)
  const handleDayWorkUnitsChange = (dayIndex: number, newWorkUnits: number) => {
    const updated = timesheet.map((d, idx) => {
      if (idx === dayIndex) {
        return {
          ...d,
          workUnits: newWorkUnits,
          note: newWorkUnits > 0 ? (d.otHours > 0 ? `Thi công + ${d.otHours}h OT` : 'Thi công bình thường') : 'Nghỉ ca',
        };
      }
      return d;
    });
    syncTimesheetToForm(updated);
  };

  // Thay đổi giờ tăng ca OT của 1 ngày
  const handleDayOTChange = (dayIndex: number, delta: number) => {
    const updated = timesheet.map((d, idx) => {
      if (idx === dayIndex) {
        const newOT = Math.max(0, (d.otHours || 0) + delta);
        return {
          ...d,
          otHours: newOT,
          note:
            d.workUnits > 0
              ? newOT > 0
                ? `Thi công + ${newOT}h OT`
                : 'Thi công bình thường'
              : newOT > 0
              ? `OT ca nghỉ ${newOT}h`
              : 'Nghỉ ca',
        };
      }
      return d;
    });
    syncTimesheetToForm(updated);
  };

  // Đổi ghi chú công việc trong ngày
  const handleDayNoteChange = (dayIndex: number, note: string) => {
    const updated = timesheet.map((d, idx) => (idx === dayIndex ? { ...d, note } : d));
    setTimesheet(updated);
    setForm((prev) => ({ ...prev, weeklyTimesheet: updated }));
  };

  // Chấm nhanh công cho cả kỳ (với chu kỳ 1 tuần hỗ trợ đủ cả 7 ngày kể cả ngày giáp tháng như 30/11; ưu tiên T2 - T7 trước)
  const handleQuickFillPeriod = (workDaysCount: number) => {
    const includeCrossMonth = cycleType === '1_WEEK';
    const isEligibleDay = (d: WeeklyDayAttendance) => {
      if (includeCrossMonth || !d.dateLabel) return true;
      const parts = d.dateLabel.split('/');
      const itemM = parts.length > 1 ? parseInt(parts[1], 10) : attendanceMonth;
      return itemM === attendanceMonth;
    };
    const remaining = workDaysCount;
    const nonSundays = timesheet.filter((d) => isEligibleDay(d) && d.dayOfWeek !== 'CN');
    let remainingNonSunday = Math.min(remaining, nonSundays.length);
    let remainingSunday = Math.max(0, remaining - nonSundays.length);

    const updated = timesheet.map((d) => {
      const isSunday = d.dayOfWeek === 'CN';
      const inPeriod = isEligibleDay(d);
      let wUnits = 0;
      if (inPeriod && !isSunday && remainingNonSunday > 0) {
        wUnits = 1;
        remainingNonSunday -= 1;
      } else if (inPeriod && isSunday && remainingSunday > 0) {
        wUnits = 1;
        remainingSunday -= 1;
      }
      return {
        ...d,
        workUnits: wUnits,
        note: wUnits > 0
          ? (isSunday ? 'Làm ca Chủ Nhật' : 'Thi công bình thường')
          : (isSunday ? 'Nghỉ Chủ Nhật' : 'Nghỉ ca'),
      };
    });
    syncTimesheetToForm(updated);
  };

  // Thêm OT vào các ngày làm việc
  const handleAddUniformOT = (hours: number) => {
    const updated = timesheet.map((d) => {
      if (d.workUnits > 0) {
        return {
          ...d,
          otHours: hours,
          note: `Thi công + ${hours}h OT`,
        };
      }
      return d;
    });
    syncTimesheetToForm(updated);
  };

  // Xóa / Đặt lại kỳ này về 0 công để chấm lại từ đầu
  const handleResetPeriod = () => {
    const updated = timesheet.map((d) => ({
      ...d,
      workUnits: 0,
      otHours: 0,
      note: d.dayOfWeek === 'CN' ? 'Nghỉ Chủ Nhật' : 'Nghỉ ca',
    }));
    syncTimesheetToForm(updated);
  };

  // Tự động tính tiền ăn ca theo số ngày công thực tế (30.000đ/ngày)
  const handleAutoCalcMeal = () => {
    const autoMeal = Math.round(form.actualWorkDays * 30000);
    updateField('mealAllowance', autoMeal);
  };

  // Xử lý in phiếu thanh toán kỳ trực tiếp
  const handleDirectPrint = () => {
    const workerToPrint = recomputeSeasonalWorkerPayroll({
      ...form,
      attendanceMonth,
      attendanceYear,
      currentWeekId: activePeriod.id,
      currentWeekLabel: activePeriod.label,
      payrollCycleType: activePeriod.cycleType,
      weeklyTimesheet: timesheet,
    });
    printSeasonalWorkerReceipt(workerToPrint, config, undefined, activePeriod.label);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim()) {
      setErrorMessage('Vui lòng nhập họ và tên công nhân kỹ thuật!');
      return;
    }
    setErrorMessage('');

    const targetDays = form.actualWorkDays !== undefined ? Math.max(0, form.actualWorkDays) : 0;
    const targetOT = form.overtimeHours !== undefined ? Math.max(0, form.overtimeHours) : 0;

    let finalTimesheet = timesheet;
    const timesheetSum = timesheet?.reduce((s, d) => s + (d.workUnits || 0), 0) || 0;
    if (!finalTimesheet || finalTimesheet.length === 0 || Math.abs(timesheetSum - targetDays) > 0.01) {
      finalTimesheet = createTimesheetForPeriod(activePeriod, targetDays, targetOT);
    }

    // Lưu vào bản ghi chu kỳ tương ứng bằng recordWorkerPeriod kèm đơn giá và thông tin tài khoản ngân hàng
    const cleanedBankAccount = (form.bankAccount || '').trim();
    const cleanedBankName = (form.bankName || '').trim() || (form.paymentMethod === 'CASH' ? 'Tiền mặt' : 'Vietcombank');
    const cleanedPaymentMethod = form.paymentMethod || 'BANK';

    // Bảo lưu toàn bộ lịch sử Kỳ Lương Tổ Đội (kho YYYY-MM_TEAM) từ cả hồ sơ gốc lẫn form hiện tại
    const preservedPeriodRecords = archiveTeamVouchersInPeriodRecords(
      {
        ...(worker?.periodRecords || {}),
        ...(form.periodRecords || {}),
      },
      form
    );

    const finalWorker = recordWorkerPeriod(
      {
        ...(worker || {}),
        ...form,
        periodRecords: preservedPeriodRecords,
        dailyRate: cycleType === 'TEAM' ? 0 : form.dailyRate,
        bankAccount: cleanedBankAccount,
        bankName: cleanedBankName,
        paymentMethod: cleanedPaymentMethod,
        payrollCycleType: cycleType,
      },
      activePeriod,
      {
        payrollCycleType: cycleType,
        project: form.project,
        dailyRate: cycleType === 'TEAM' ? 0 : form.dailyRate,
        actualWorkDays: cycleType === 'TEAM' ? undefined : targetDays,
        overtimeHours: cycleType === 'TEAM' ? 0 : targetOT,
        weeklyTimesheet: cycleType === 'TEAM' ? undefined : finalTimesheet,
        mealAllowance: cycleType === 'TEAM' ? 0 : form.mealAllowance,
        travelSafetyAllowance: cycleType === 'TEAM' ? 0 : form.travelSafetyAllowance,
        otherBonus: cycleType === 'TEAM' ? undefined : form.otherBonus,
        advancePayment: cycleType === 'TEAM' ? undefined : form.advancePayment,
        hasTaxCommitment: form.hasTaxCommitment,
        bankAccount: cleanedBankAccount,
        bankName: cleanedBankName,
        paymentMethod: cleanedPaymentMethod,
        notes: form.notes,
        status: form.status,
      }
    );

    try {
      localStorage.setItem('seasonal_payroll_active_tab', cycleType);
    } catch {}

    onSave({
      ...finalWorker,
      dailyRate: cycleType === 'TEAM' ? 0 : finalWorker.dailyRate,
      bankAccount: cleanedBankAccount,
      bankName: cleanedBankName,
      paymentMethod: cleanedPaymentMethod,
      bankUpdatedAt: Date.now(),
      allowanceUpdatedAt: Date.now(),
      payrollCycleType: cycleType,
      // Chỉ đóng dấu thời gian chu kỳ khi người dùng THỰC SỰ đổi chu kỳ (hoặc thêm thợ mới)
      ...(!worker || (worker.payrollCycleType || '1_MONTH') !== cycleType
        ? { cycleUpdatedAt: Date.now() }
        : {}),
    } as SeasonalWorker);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-xl shadow-2xl max-w-5xl w-full max-h-[94vh] flex flex-col border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
        {/* Header Toolbar */}
        <div className="bg-gradient-to-r from-[#0f3d64] via-[#154c79] to-[#0f3d64] text-white p-4 px-6 rounded-t-xl flex items-center justify-between shrink-0 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-400/20 border border-amber-400/40 rounded-xl">
              <HardHat className="w-6 h-6 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base leading-tight">
                  {isEditing ? `Hồ sơ công nhân: ${worker?.fullName}` : 'Thêm mới Công nhân kỹ thuật / Lao động thời vụ'}
                </h3>
                <span className="px-2 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[10px] uppercase tracking-wider">
                  {cycleType === '1_WEEK'
                    ? 'Lương 1 Tuần'
                    : cycleType === '2_WEEKS'
                    ? 'Lương 2 Tuần'
                    : cycleType === 'TEAM'
                    ? 'Tổ Đội'
                    : 'Lương Tháng'}
                </span>
              </div>
              <p className="text-xs text-sky-200 mt-0.5">
                {cycleType === '1_WEEK'
                  ? 'Nhân sự thuộc Tab Bản Lương 1 Tuần — Chấm công 7 ngày/tuần, đơn giá ngày, OT và thuế TNCN 10%'
                  : cycleType === '2_WEEKS'
                  ? 'Nhân sự thuộc Tab Bản Lương 2 Tuần — Chấm công 15 ngày/đợt, đơn giá ngày, OT và thuế TNCN 10%'
                  : cycleType === 'TEAM'
                  ? 'Nhân sự thuộc Nhóm Tổ Đội — Không cần chấm công, chọn trả lương trực tiếp tại Bản Lương để thống kê chi phí dự án & tháng'
                  : 'Nhân sự thuộc Tab Bản Lương Tháng — Chấm công cả tháng, đơn giá ngày, OT và thuế TNCN 10%'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* NÚT IN PHIẾU THANH TOÁN TUẦN TRỰC TIẾP */}
            <button
              type="button"
              onClick={handleDirectPrint}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-sm"
              title="In phiếu thanh toán tiền công tuần (Mẫu 03-LĐTL)"
            >
              <Printer className="w-4 h-4 text-emerald-100" />
              <span>In phiếu thanh toán</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-white/20 text-white/80 hover:text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-800 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Nhóm 1: Thông tin nhân thân & nghề nghiệp */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5 border-b pb-1 border-slate-200">
              <User className="w-4 h-4 text-sky-700" />
              <span>1. Thông tin lý lịch & Chuyên môn kỹ thuật</span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mã nhân công *</label>
                <input
                  type="text"
                  required
                  value={form.code}
                  onChange={(e) => updateField('code', e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono font-bold text-sky-900 uppercase"
                  placeholder="PNC-TV01"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Họ và tên công nhân *</label>
                <input
                  type="text"
                  required
                  value={form.fullName}
                  onChange={(e) => updateField('fullName', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-bold text-slate-900"
                  placeholder="Nguyễn Văn A"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số điện thoại</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500"
                  placeholder="09xx xxx xxx"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số CCCD / CMND</label>
                <input
                  type="text"
                  value={form.idCard}
                  onChange={(e) => updateField('idCard', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono"
                  placeholder="0790xxxxxxxx"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Nghề nghiệp (Phân loại)</span>
                  <button
                    type="button"
                    onClick={() => setIsCustomTradeInput((prev) => !prev)}
                    className="text-[10px] text-sky-700 hover:underline font-normal cursor-pointer"
                  >
                    {isCustomTradeInput ? 'Chọn từ danh sách' : '+ Gõ tay khác'}
                  </button>
                </label>
                {isCustomTradeInput ? (
                  <input
                    type="text"
                    value={form.trade}
                    onChange={(e) => updateField('trade', e.target.value)}
                    className="w-full px-3 py-2 border border-sky-400 rounded focus:ring-2 focus:ring-sky-500 font-semibold text-slate-800 bg-white"
                    placeholder="Nhập nghề nghiệp / vị trí tay nghề..."
                  />
                ) : (
                  <select
                    value={form.trade}
                    onChange={(e) => {
                      if (e.target.value === '__CUSTOM_TRADE__') {
                        setIsCustomTradeInput(true);
                      } else {
                        const nextTrade = e.target.value;
                        const nextLevel = skillLevelForTradeCategory(nextTrade);
                        setForm((prev) =>
                          recomputeSeasonalWorkerPayroll({
                            ...prev,
                            trade: nextTrade,
                            ...(nextLevel ? { skillLevel: nextLevel } : {}),
                          })
                        );
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 bg-white font-semibold text-slate-800 cursor-pointer"
                  >
                    {!form.trade && <option value="">— Chọn phân loại nghề —</option>}
                    {form.trade && !availableTrades.includes(form.trade) && (
                      <option value={form.trade}>{form.trade} (chưa phân loại)</option>
                    )}
                    {availableTrades.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    <option value="__CUSTOM_TRADE__">+ Nhập nghề nghiệp / vị trí khác...</option>
                  </select>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Bậc thợ / Xếp loại tay nghề</label>
                <select
                  value={form.skillLevel}
                  onChange={(e) => updateField('skillLevel', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 bg-white"
                >
                  <option value="Thợ bậc 5/7 (Chứng chỉ 6G)">Thợ bậc 5/7 (Chứng chỉ 6G)</option>
                  <option value="Thợ bậc 4/7">Thợ bậc 4/7</option>
                  <option value="Thợ bậc 3/7">Thợ bậc 3/7</option>
                  <option value="Thợ chính">Thợ chính lành nghề</option>
                  <option value="Thợ lành nghề">Thợ lành nghề</option>
                  <option value="Thợ phụ">Thợ phụ công trình</option>
                  <option value="Kỹ thuật viên">Kỹ thuật viên bảo trì</option>
                </select>
              </div>

              <div className="md:col-span-3 bg-sky-50/70 border border-sky-200 rounded-xl p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <label className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-sky-700" />
                    <span>Khai báo Chu kỳ nhận lương * (Phân loại sang Bản Lương 1 Tuần / 2 Tuần / Lương Tháng / Tổ Đội)</span>
                  </label>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                    Hiển thị bên Bản Lương:{' '}
                    {cycleType === '1_WEEK'
                      ? 'Tab Bản Lương 1 Tuần'
                      : cycleType === '2_WEEKS'
                      ? 'Tab Bản Lương 2 Tuần'
                      : cycleType === 'TEAM'
                      ? 'Tab Bản Lương Tổ Đội (Không qua Chấm Công)'
                      : 'Tab Bản Lương Tháng'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleCycleChange('1_WEEK')}
                    className={`px-3 py-2.5 rounded-lg border text-left transition cursor-pointer flex items-center justify-between ${
                      cycleType === '1_WEEK'
                        ? 'bg-[#0f3d64] text-white border-[#0f3d64] shadow-sm ring-2 ring-[#0f3d64]/20'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-sky-50'
                    }`}
                  >
                    <div>
                      <div className="font-black text-xs">Lương 1 Tuần</div>
                      <div className={`text-[10px] ${cycleType === '1_WEEK' ? 'text-sky-200' : 'text-slate-500'}`}>
                        Hiện vào Tab Bản Lương 1 Tuần
                      </div>
                    </div>
                    {cycleType === '1_WEEK' && (
                      <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[9px]">ĐANG CHỌN</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCycleChange('2_WEEKS')}
                    className={`px-3 py-2.5 rounded-lg border text-left transition cursor-pointer flex items-center justify-between ${
                      cycleType === '2_WEEKS'
                        ? 'bg-[#0f3d64] text-white border-[#0f3d64] shadow-sm ring-2 ring-[#0f3d64]/20'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-sky-50'
                    }`}
                  >
                    <div>
                      <div className="font-black text-xs">Lương 2 Tuần</div>
                      <div className={`text-[10px] ${cycleType === '2_WEEKS' ? 'text-sky-200' : 'text-slate-500'}`}>
                        Hiện vào Tab Bản Lương 2 Tuần
                      </div>
                    </div>
                    {cycleType === '2_WEEKS' && (
                      <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[9px]">ĐANG CHỌN</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCycleChange('1_MONTH')}
                    className={`px-3 py-2.5 rounded-lg border text-left transition cursor-pointer flex items-center justify-between ${
                      cycleType === '1_MONTH'
                        ? 'bg-[#0f3d64] text-white border-[#0f3d64] shadow-sm ring-2 ring-[#0f3d64]/20'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-sky-50'
                    }`}
                  >
                    <div>
                      <div className="font-black text-xs">Lương Tháng</div>
                      <div className={`text-[10px] ${cycleType === '1_MONTH' ? 'text-sky-200' : 'text-slate-500'}`}>
                        Hiện vào Tab Bản Lương Tháng
                      </div>
                    </div>
                    {cycleType === '1_MONTH' && (
                      <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[9px]">ĐANG CHỌN</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCycleChange('TEAM')}
                    className={`px-3 py-2.5 rounded-lg border text-left transition cursor-pointer flex items-center justify-between ${
                      cycleType === 'TEAM'
                        ? 'bg-purple-900 text-white border-purple-900 shadow-sm ring-2 ring-purple-700/30'
                        : 'bg-white text-slate-700 border-purple-300 hover:bg-purple-50'
                    }`}
                  >
                    <div>
                      <div className="font-black text-xs flex items-center gap-1">
                        <span>Tổ Đội</span>
                      </div>
                      <div className={`text-[10px] ${cycleType === 'TEAM' ? 'text-purple-200' : 'text-slate-500'}`}>
                        Không chấm công • Chọn trả ở Bản Lương
                      </div>
                    </div>
                    {cycleType === 'TEAM' && (
                      <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[9px]">ĐANG CHỌN</span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Nhóm 2: Công trình & Tổ đội thi công */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5 border-b pb-1 border-slate-200">
              <Building className="w-4 h-4 text-sky-700" />
              <span>2. Công trình, Đội thi công & Trạng thái</span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Công trình / Dự án</span>
                  <button
                    type="button"
                    onClick={() => setIsCustomProjectInput((prev) => !prev)}
                    className="text-[10px] text-emerald-700 hover:underline font-bold cursor-pointer"
                    title="Tham chiếu trực tiếp từ mục 3. Danh Sách Dự Án"
                  >
                    {isCustomProjectInput ? 'Chọn từ Bản Dự Án' : `Ref Bản Dự Án (${availableProjects.length})`}
                  </button>
                </label>
                {isCustomProjectInput ? (
                  <input
                    type="text"
                    value={form.project}
                    onChange={(e) => updateField('project', e.target.value)}
                    className="w-full px-3 py-2 border border-sky-400 rounded focus:ring-2 focus:ring-sky-500 font-medium bg-white"
                    placeholder="Nhập tên công trình / dự án..."
                  />
                ) : (
                  <select
                    value={form.project}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__CUSTOM_PROJECT__') {
                        setIsCustomProjectInput(true);
                        return;
                      }
                      const matchedProj = availableProjects.find((p) => p.name === val);
                      setForm((prev) => {
                        const nextLeader =
                          matchedProj?.managerName &&
                          (!prev.teamLeader ||
                            availableProjects.some((p) => p.managerName === prev.teamLeader))
                            ? matchedProj.managerName
                            : prev.teamLeader;
                        return recomputeSeasonalWorkerPayroll({
                          ...prev,
                          project: val,
                          teamLeader: nextLeader,
                        });
                      });
                    }}
                    className="w-full px-3 py-2 border border-sky-400 rounded focus:ring-2 focus:ring-sky-500 bg-white font-bold text-[#0f3d64] cursor-pointer"
                  >
                    {form.project && !availableProjects.some((p) => p.name === form.project) && (
                      <option value={form.project}>
                        {form.project} (Hiện tại)
                      </option>
                    )}
                    <optgroup label={`Danh sách từ Bản Dự Án (${availableProjects.length} dự án)`}>
                      {availableProjects.map((p) => (
                        <option key={p.id || p.code} value={p.name}>
                          {p.code ? `[${p.code}] ` : ''}{p.name}
                          {p.status === 'COMPLETED' ? ' (Đã hoàn thành)' : ''}
                        </option>
                      ))}
                    </optgroup>
                    <option value="__CUSTOM_PROJECT__">+ Nhập tên công trình khác...</option>
                  </select>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tên Tổ Đội</label>
                {isAddingTeam ? (
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const name = newTeamName.trim();
                          if (!name) return;
                          onAddTeamName?.(name);
                          updateField('teamName', name);
                          setNewTeamName('');
                          setIsAddingTeam(false);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setIsAddingTeam(false);
                        }
                      }}
                      className="flex-1 min-w-0 px-3 py-2 border border-sky-400 rounded focus:ring-2 focus:ring-sky-500"
                      placeholder="VD: Tổ đội 6, Tổ anh Hùng..."
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const name = newTeamName.trim();
                        if (!name) return;
                        onAddTeamName?.(name);
                        updateField('teamName', name);
                        setNewTeamName('');
                        setIsAddingTeam(false);
                      }}
                      className="px-2.5 py-2 bg-sky-700 text-white rounded font-semibold text-xs cursor-pointer hover:bg-sky-800"
                    >
                      Thêm
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsAddingTeam(false)}
                      className="px-2 py-2 border border-slate-300 rounded text-xs text-slate-600 cursor-pointer hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                  </div>
                ) : (
                  <select
                    value={form.teamName || ''}
                    onChange={(e) => {
                      if (e.target.value === '__ADD_TEAM__') {
                        setIsAddingTeam(true);
                      } else {
                        updateField('teamName', e.target.value);
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 bg-white font-semibold text-slate-800 cursor-pointer"
                  >
                    <option value="">— Chưa chọn tổ đội —</option>
                    {form.teamName && !availableTeamNames.includes(form.teamName) && (
                      <option value={form.teamName}>{form.teamName} (Hiện tại)</option>
                    )}
                    {availableTeamNames.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    {onAddTeamName && <option value="__ADD_TEAM__">+ Thêm tổ đội mới...</option>}
                  </select>
                )}
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Chỉ huy / Tổ trưởng phụ trách</label>
                <input
                  type="text"
                  value={form.teamLeader}
                  onChange={(e) => updateField('teamLeader', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500"
                  placeholder="KS. Trần Văn Minh"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Trạng thái công việc</label>
                <select
                  value={form.status}
                  onChange={(e) => updateField('status', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 bg-white font-semibold"
                >
                  <option value="ACTIVE">Đang thi công tại công trình</option>
                  <option value="COMPLETED">Đã hoàn thành đợt khoán</option>
                  <option value="PAUSED">Tạm ngưng công việc</option>
                </select>
              </div>
            </div>
          </div>

          {/* ========================================================================= */}
          {/* Nhóm 3: BẢNG CHẤM CÔNG & CHỌN CHU KỲ (1 TUẦN HOẶC 2 TUẦN) */}
          {/* ========================================================================= */}
          <div className="bg-gradient-to-b from-sky-50/70 to-slate-50/50 border-2 border-sky-300/80 rounded-2xl p-4.5 space-y-4 shadow-xs">
            {/* Header Mục 3: Tiêu đề & Chế độ */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200/90 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-[#0f3d64] text-white rounded-xl shadow-xs">
                  <CalendarCheck className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900">
                      {cycleType === 'TEAM'
                        ? '3. CHẾ ĐỘ NHẬN LƯƠNG THEO KỲ TỔ ĐỘI & THUẾ TNCN'
                        : '3. BẢNG CHẤM CÔNG & ĐƠN GIÁ LƯƠNG THEO CHU KỲ'}
                    </h4>
                    <span className="px-2 py-0.5 bg-amber-400 text-slate-950 font-black rounded text-[10px] uppercase">
                      {cycleType === '1_WEEK'
                        ? 'Lương 1 Tuần'
                        : cycleType === '2_WEEKS'
                        ? 'Lương 2 Tuần'
                        : cycleType === 'TEAM'
                        ? 'Tổ Đội (Nhận lương theo kỳ • Không chấm công)'
                        : 'Lương Cả Tháng'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {cycleType === 'TEAM'
                      ? 'Nhân sự Tổ Đội không chấm công và không áp đơn giá ngày công cố định (mỗi tuần/kỳ có thể nhận mức lương khác nhau).'
                      : 'Hỗ trợ chuyển đổi giữa chu kỳ 1 tuần, 2 tuần và cả tháng. Tự động đồng bộ với link chấm công di động.'}
                  </p>
                </div>
              </div>

              {/* Tùy chọn chuyển đổi chế độ */}
              {cycleType !== 'TEAM' && (
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-300 text-xs shadow-2xs">
                  <button
                    type="button"
                    onClick={() => setAttendanceMode('WEEKLY_SHEET')}
                    className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 cursor-pointer ${
                      attendanceMode === 'WEEKLY_SHEET'
                        ? 'bg-[#0f3d64] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <CalendarCheck className="w-3.5 h-3.5" />
                    <span>Bảng chấm công chi tiết</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendanceMode('MANUAL')}
                    className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 cursor-pointer ${
                      attendanceMode === 'MANUAL'
                        ? 'bg-[#0f3d64] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    <span>Nhập số công trực tiếp</span>
                  </button>
                </div>
              )}
            </div>

            {/* THÔNG BÁO BẢO LƯU LỊCH SỬ LƯƠNG TỔ ĐỘI KHI CHUYỂN SANG LƯƠNG TUẦN / 2 TUẦN / THÁNG */}
            {cycleType !== 'TEAM' && (() => {
              const archivedSummary = getAllArchivedTeamVouchersSummary({
                ...form,
                periodRecords: {
                  ...(worker?.periodRecords || {}),
                  ...(form.periodRecords || {}),
                },
              });
              if (archivedSummary.totalOrders <= 0) return null;
              return (
                <div className="bg-purple-50 border border-purple-300 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-purple-700 shrink-0 mt-0.5" />
                  <div className="text-purple-950 leading-relaxed">
                    <span className="font-black">Đang bảo lưu an toàn lịch sử Lương Tổ Đội:</span>{' '}
                    <strong>{archivedSummary.totalOrders} kỳ lương Tổ Đội</strong>{' '}
                    (tổng thực lĩnh{' '}
                    <strong className="font-mono text-emerald-700">
                      {formatNumberOnly(archivedSummary.totalNet)} đ
                    </strong>
                    {archivedSummary.months.length > 0
                      ? ` • Tháng ${archivedSummary.months.join(', ')}`
                      : ''}
                    ). Dữ liệu Tổ Đội cũ vẫn giữ nguyên vẹn tại{' '}
                    <strong>Tab Bản Lương Tổ Đội</strong> &{' '}
                    <strong>Báo Cáo Tài Chính</strong> — bạn chỉ cần nhập <strong>Đơn giá ngày</strong> và chấm công chu kỳ mới mà không lo mất data cũ.
                  </div>
                </div>
              );
            })()}

            {/* GIAO DIỆN RIÊNG CHO NHÓM TỔ ĐỘI (KHÔNG ĐƠN GIÁ NGÀY, KHÔNG CHẤM CÔNG — LƯƠNG THEO TỪNG KỲ) */}
            {cycleType === 'TEAM' && (
              <div className="space-y-3.5 text-xs">
                <div className="bg-purple-50/90 border border-purple-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 max-w-2xl">
                    <div className="font-black text-purple-950 flex items-center gap-2">
                      <span className="px-2 py-0.5 bg-purple-700 text-white rounded text-[10px] uppercase">Tổ Đội</span>
                      <span>Nhận lương linh hoạt theo từng Kỳ Lương Tổ Đội (không cố định đơn giá ngày công)</span>
                    </div>
                    <p className="text-[11px] text-purple-800 leading-relaxed">
                      • Công nhân Tổ Đội không xuất hiện trong <strong>2.2 Bản Chấm Công</strong> và không gán cứng mức lương vào đơn giá ngày vì mỗi tuần/đợt có thể nhận số tiền khác nhau.
                      <br />• Để nhập hoặc điều chỉnh tiền lương từng đợt của công nhân này, hãy lập kỳ lương tại <strong>2.3 Bản Lương → Tab Bản Lương Tổ Đội (+ Tạo kỳ lương Tổ Đội)</strong>.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Bộ chọn Tháng / Năm tra cứu các kỳ lương đã nhận của Tổ Đội */}
                    <div className="flex items-center gap-1 bg-white border border-purple-300 rounded-lg p-1 shadow-2xs">
                      <button
                        type="button"
                        onClick={() => handleStepMonth('PREV')}
                        className="p-1 hover:bg-purple-50 rounded text-slate-600 cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <select
                        value={attendanceMonth}
                        onChange={(e) => handleMonthChange(parseInt(e.target.value, 10))}
                        className="bg-transparent font-black text-purple-950 text-xs py-0.5 pr-1 border-none focus:ring-0 cursor-pointer"
                      >
                        {MONTHS_LIST.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <span className="text-slate-300">/</span>
                      <select
                        value={attendanceYear}
                        onChange={(e) => handleYearChange(parseInt(e.target.value, 10))}
                        className="bg-transparent font-black text-purple-950 text-xs py-0.5 pl-1 pr-1 border-none focus:ring-0 cursor-pointer font-mono"
                      >
                        {getYearOptions(attendanceYear, 2025).map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleStepMonth('NEXT')}
                        className="p-1 hover:bg-purple-50 rounded text-slate-600 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <span
                      className={`px-3 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5 border ${
                        teamMonthSummary.count > 0
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      <CheckCircle2 className={`w-4 h-4 ${teamMonthSummary.count > 0 ? 'text-emerald-600' : 'text-slate-400'}`} />
                      <span>
                        {teamMonthSummary.count > 0
                          ? `Đã nhận ${teamMonthSummary.count} kỳ trong T${attendanceMonth}/${attendanceYear}`
                          : `Chưa có kỳ lương T${attendanceMonth}/${attendanceYear}`}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Bảng liệt kê các kỳ lương đã nhận trong tháng đang chọn (nếu có) */}
                <div className="bg-white border border-purple-200 rounded-xl overflow-hidden shadow-2xs">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                    <span className="font-bold text-slate-800 text-[11px] uppercase tracking-wide">
                      Danh sách các kỳ lương đã lập trong Tháng {attendanceMonth}/{attendanceYear}
                    </span>
                    <span className="text-[11px] text-purple-800 font-bold">
                      Tổng thực nhận: <span className="font-mono">{formatNumberOnly(teamMonthSummary.totalNet)} đ</span>
                    </span>
                  </div>

                  {teamVouchersInSelectedMonth.length === 0 ? (
                    <div className="p-4 text-center text-slate-500 text-xs">
                      Chưa phát sinh kỳ lương Tổ Đội nào cho công nhân này trong <strong>Tháng {attendanceMonth}/{attendanceYear}</strong>.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-purple-50/60 text-purple-950 font-bold border-b border-purple-100 text-[11px]">
                          <tr>
                            <th className="py-2 px-3">Kỳ lương / Đợt</th>
                            <th className="py-2 px-3">Ngày chi</th>
                            <th className="py-2 px-3">Dự án thi công</th>
                            <th className="py-2 px-3 text-right">Tiền lương kỳ</th>
                            <th className="py-2 px-3 text-right">Phụ cấp / Thưởng</th>
                            <th className="py-2 px-3 text-right">Tạm ứng trừ kỳ</th>
                            <th className="py-2 px-3 text-right">Thuế TNCN</th>
                            <th className="py-2 px-3 text-right">Thực lĩnh kỳ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {teamVouchersInSelectedMonth.map((v, idx) => {
                            const sal = Math.max(0, Math.round(Number(v.salaryByDays || 0)));
                            const bon = Math.max(0, Math.round(Number(v.otherBonus || 0)));
                            const inc = sal + bon;
                            const tax = !form.hasTaxCommitment && inc >= 2000000 ? Math.round(inc * 0.1) : 0;
                            const adv = Math.max(0, Math.round(Number(v.advancePayment || 0)));
                            const net = Math.max(0, inc - tax - adv);
                            return (
                              <tr key={v.id || idx} className="hover:bg-purple-50/30">
                                <td className="py-2 px-3 font-bold text-purple-900 font-mono">
                                  {v.batchCode || `Đợt ${idx + 1}`}
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-600">
                                  {v.paymentDate || '—'}
                                </td>
                                <td className="py-2 px-3 font-semibold text-[#0f3d64]">
                                  {v.project || form.project || '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">
                                  {formatNumberOnly(sal)} đ
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-emerald-700">
                                  {bon > 0 ? `${formatNumberOnly(bon)} đ` : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-rose-700">
                                  {adv > 0 ? `${formatNumberOnly(adv)} đ` : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono text-rose-600">
                                  {tax > 0 ? `${formatNumberOnly(tax)} đ` : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-black text-emerald-700">
                                  {formatNumberOnly(net)} đ
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Cấu hình Cam kết thuế 08 cho nhân sự Tổ Đội */}
                <div className="bg-white p-3 rounded-xl border border-slate-300 flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 cursor-pointer font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={form.hasTaxCommitment}
                      onChange={(e) => updateField('hasTaxCommitment', e.target.checked)}
                      className="w-4 h-4 text-purple-700 rounded focus:ring-purple-500"
                    />
                    <span>Đã có Cam kết 08/CK-TNCN (Áp dụng khi tính các kỳ lương Tổ Đội)</span>
                  </label>
                  <span className="text-[11px] font-semibold text-slate-600">
                    {form.hasTaxCommitment
                      ? '✓ Miễn khấu trừ thuế TNCN 10% tại nguồn'
                      : '⚠ Khấu trừ 10% đối với kỳ lương từ 2.000.000đ trở lên'}
                  </span>
                </div>
              </div>
            )}

            {/* BẢNG CHẤM CÔNG CHI TIẾT THEO CHU KỲ */}
            {cycleType !== 'TEAM' && attendanceMode === 'WEEKLY_SHEET' && (
              <div className="bg-white border border-sky-300 rounded-xl p-4 shadow-sm space-y-4">
                {/* THANH ĐIỀU HÀNH THÁNG & NĂM & CHU KỲ */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-slate-50 via-sky-50/50 to-slate-50 p-3 rounded-xl border border-slate-200">
                  {/* BỘ CHỌN THÁNG VÀ NĂM */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 bg-white border border-slate-300 rounded-lg p-0.5 shadow-2xs">
                      <button
                        type="button"
                        onClick={() => handleStepMonth('PREV')}
                        className="p-1.5 hover:bg-slate-100 rounded text-slate-600 hover:text-slate-900 transition cursor-pointer"
                        title="Tháng trước"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>

                      {/* Chọn Tháng */}
                      <div className="flex items-center gap-1 px-1">
                        <Calendar className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                        <select
                          value={attendanceMonth}
                          onChange={(e) => handleMonthChange(parseInt(e.target.value, 10))}
                          className="bg-transparent font-black text-slate-800 text-xs py-1 pr-1 border-none focus:ring-0 cursor-pointer"
                        >
                          {MONTHS_LIST.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Chọn Năm */}
                      <span className="text-slate-300">/</span>
                      <select
                        value={attendanceYear}
                        onChange={(e) => handleYearChange(parseInt(e.target.value, 10))}
                        className="bg-transparent font-black text-slate-800 text-xs py-1 pl-1 pr-2 border-none focus:ring-0 cursor-pointer font-mono"
                      >
                        {getYearOptions(attendanceYear, 2025).map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => handleStepMonth('NEXT')}
                        className="p-1.5 hover:bg-slate-100 rounded text-slate-600 hover:text-slate-900 transition cursor-pointer"
                        title="Tháng sau"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    {/* NÚT CHUYỂN CHU KỲ (1 TUẦN / 2 TUẦN) */}
                    <div className="flex items-center bg-white p-0.5 rounded-lg border border-slate-300 text-xs shadow-2xs">
                      <span className="text-[11px] font-bold text-slate-600 px-2 flex items-center gap-1">
                        <Layers className="w-3.5 h-3.5 text-sky-700" />
                        <span>Chu kỳ:</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCycleChange('1_WEEK')}
                        className={`px-2.5 py-1 rounded font-bold text-xs transition cursor-pointer ${
                          cycleType === '1_WEEK'
                            ? 'bg-[#0f3d64] text-white shadow-xs'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Lương 1 Tuần
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCycleChange('2_WEEKS')}
                        className={`px-2.5 py-1 rounded font-bold text-xs transition cursor-pointer ${
                          cycleType === '2_WEEKS'
                            ? 'bg-[#0f3d64] text-white shadow-xs'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Lương 2 Tuần
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCycleChange('1_MONTH')}
                        className={`px-2.5 py-1 rounded font-bold text-xs transition cursor-pointer ${
                          cycleType === '1_MONTH'
                            ? 'bg-[#0f3d64] text-white shadow-xs'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Lương Tháng
                      </button>
                    </div>
                  </div>

                  {/* CÁC NÚT CHẤM NHANH 1-CLICK */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {cycleType === '1_MONTH' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleQuickFillPeriod(26)}
                          className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer text-xs shadow-2xs"
                          title="Chấm đủ 26 công tiêu chuẩn cả tháng"
                        >
                          <Zap className="w-3.5 h-3.5 text-emerald-600" />
                          <span>⚡ 26 công (Tiêu chuẩn tháng)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickFillPeriod(timesheet.length)}
                          className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer text-xs shadow-2xs"
                          title="Chấm tất cả các ngày trong tháng (kể cả Chủ nhật)"
                        >
                          <Zap className="w-3.5 h-3.5 text-blue-600" />
                          <span>⚡ Đủ cả tháng ({timesheet.length} ngày)</span>
                        </button>
                      </>
                    ) : cycleType === '1_WEEK' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleQuickFillPeriod(6)}
                          className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer text-xs shadow-2xs"
                          title="Chấm đủ 1 công từ Thứ 2 đến Thứ 7 (6 công)"
                        >
                          <Zap className="w-3.5 h-3.5 text-emerald-600" />
                          <span>⚡ 6 công (T2 - T7)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleQuickFillPeriod(7)}
                          className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer text-xs shadow-2xs"
                          title="Chấm cả 7 ngày bao gồm Chủ nhật (7 công)"
                        >
                          <Zap className="w-3.5 h-3.5 text-blue-600" />
                          <span>⚡ 7 công (T2 - CN)</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleQuickFillPeriod(activePeriod.maxStandardDays || 13)}
                          className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer text-xs shadow-2xs"
                          title={`Chấm đủ ${activePeriod.maxStandardDays || 13} công tiêu chuẩn của đợt 2 tuần`}
                        >
                          <Zap className="w-3.5 h-3.5 text-emerald-600" />
                          <span>⚡ {activePeriod.maxStandardDays || 13} công tiêu chuẩn</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleQuickFillPeriod(timesheet.length)}
                          className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 rounded-lg font-bold flex items-center gap-1 transition cursor-pointer text-xs shadow-2xs"
                          title="Chấm tất cả các ngày trong đợt (kể cả Chủ nhật)"
                        >
                          <Zap className="w-3.5 h-3.5 text-blue-600" />
                          <span>⚡ Đủ cả đợt ({timesheet.length} ngày)</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => handleAddUniformOT(2)}
                      className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg font-bold transition cursor-pointer text-xs shadow-2xs"
                      title="Thêm 2 giờ OT vào các ngày làm việc"
                    >
                      <span>+2h OT/ngày</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleResetPeriod}
                      className="px-2.5 py-1.5 text-slate-600 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 rounded-lg font-semibold transition cursor-pointer text-xs flex items-center gap-1"
                      title="Đặt lại toàn bộ ngày về 0 công để chấm lại từ đầu"
                    >
                      <RotateCcw className="w-3 h-3 text-rose-500" />
                      <span>Xóa trắng (0 công)</span>
                    </button>
                  </div>
                </div>

                {/* THANH CHỌN KỲ TRỰC QUAN (DANH SÁCH TUẦN HOẶC ĐỢT 2 TUẦN) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span className="flex items-center gap-1.5 font-bold text-slate-800">
                      <Clock className="w-3.5 h-3.5 text-sky-700" />
                      <span>
                        {cycleType === '1_WEEK'
                          ? 'Chọn tuần thi công:'
                          : cycleType === '1_MONTH'
                          ? 'Chọn kỳ cả tháng:'
                          : 'Chọn đợt thi công (2 tuần):'}
                      </span>
                    </span>
                    <span className="text-[11px] text-sky-800 font-bold">
                      {activePeriod?.label}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                    {payrollPeriods.map((p) => {
                      const isSelected = p.id === selectedPeriodId;
                      const pYear = p.year || parseInt(p.periodKey?.split('-')[0], 10) || attendanceYear;
                      const pMonth = p.month || parseInt(p.periodKey?.split('-')[1]?.split('_')[0], 10) || attendanceMonth;
                      const monthlyMap = form.monthlyAttendance || worker?.monthlyAttendance;
                      let hasMonthlyMap = false;
                      let periodDaysFromMonthly = 0;
                      let periodOtFromMonthly = 0;
                      if (monthlyMap && p.dates) {
                        p.dates.forEach((dateStr) => {
                          const resolved = resolveDateInPeriod(dateStr, pYear, pMonth);
                          if (monthlyMap[resolved.monthKey]?.days !== undefined) {
                            hasMonthlyMap = true;
                          }
                          const dRec = getMonthlyDayDetailForDate(monthlyMap, dateStr, pYear, pMonth, false);
                          if (dRec) {
                            if (dRec.statusType !== 'ABSENT' && dRec.statusType !== 'LEAVE' && dRec.statusType !== 'OT_ONLY') {
                              periodDaysFromMonthly +=
                                dRec.statusType === 'LATE' && !(Number(dRec.workUnits || 0) > 0)
                                  ? 1
                                  : Number(dRec.workUnits || 0);
                            }
                            if (dRec.statusType !== 'LEAVE') {
                              periodOtFromMonthly += Number(dRec.otHours || 0);
                            }
                          }
                        });
                      }
                      periodDaysFromMonthly = Math.round(periodDaysFromMonthly * 10) / 10;

                      const recDays = hasMonthlyMap
                        ? periodDaysFromMonthly
                        : Number(form.periodRecords?.[p.periodKey]?.actualWorkDays || 0);
                      const hasRecord = hasMonthlyMap
                        ? periodDaysFromMonthly > 0 || periodOtFromMonthly > 0
                        : Boolean(form.periodRecords?.[p.periodKey]?.isRecorded && recDays > 0);

                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handlePeriodChange(p.id)}
                          className={`p-2.5 rounded-xl text-left border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#0f3d64] text-white border-[#0f3d64] shadow-md ring-2 ring-sky-300/60 scale-[1.01]'
                              : 'bg-slate-50 hover:bg-sky-50/70 border-slate-200 text-slate-700 hover:border-sky-300'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-0.5">
                            <span className="font-extrabold text-xs">{p.shortLabel}</span>
                            {isSelected && (
                              <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                            )}
                          </div>
                          <div
                            className={`text-[10px] font-mono ${
                              isSelected ? 'text-sky-200' : 'text-slate-500'
                            }`}
                          >
                            {p.dates[0]} - {p.dates[p.dates.length - 1]}
                          </div>
                          <div className="mt-1">
                            {hasRecord && recDays !== undefined ? (
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full ${
                                  isSelected
                                    ? 'bg-emerald-400 text-slate-950'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                Đã chấm: {recDays} công
                              </span>
                            ) : (
                              <span
                                className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-full ${
                                  isSelected
                                    ? 'bg-amber-400 text-slate-950'
                                    : 'bg-slate-200 text-slate-600'
                                }`}
                              >
                                Chưa chấm (0 công)
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* =================================================================== */}
                {/* CÁC Ô CHẤM CÔNG CHI TIẾT TỪNG NGÀY (ICON NHỎ GỌN, HIỆN ĐẠI) */}
                {/* =================================================================== */}
                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-10 gap-1.5 max-h-[360px] overflow-y-auto p-1">
                  {timesheet.map((day, idx) => {
                    const isSunday = day.dayOfWeek === 'CN';
                    const isFullDay = day.workUnits === 1;
                    const isHalfDay = day.workUnits === 0.5;
                    const isOff = day.workUnits === 0;
                    const hasOT = day.otHours > 0;

                    return (
                      <div
                        key={`${day.dayOfWeek}_${day.dateLabel || idx}`}
                        className={`rounded-lg border p-1.5 flex flex-col justify-between transition-all duration-150 ${
                          isFullDay
                            ? 'bg-emerald-50/70 border-emerald-400 ring-1 ring-emerald-200'
                            : isHalfDay
                            ? 'bg-amber-50/70 border-amber-400 ring-1 ring-amber-200'
                            : isSunday
                            ? 'bg-rose-50/30 border-rose-200/80'
                            : 'bg-slate-50/70 border-slate-200'
                        }`}
                      >
                        {/* Phần tiêu đề ngày & Thứ (nhỏ gọn) */}
                        <div className="flex items-center justify-between pb-1 border-b border-slate-200/70 mb-1">
                          <span
                            className={`px-1 py-0.2 rounded text-[9px] font-black ${
                              isSunday
                                ? 'bg-rose-100 text-rose-700 border border-rose-300'
                                : 'bg-[#0f3d64] text-white'
                            }`}
                          >
                            {day.dayOfWeek}
                          </span>
                          <span className="text-[10px] font-mono font-bold text-slate-700">
                            {day.dateLabel || activePeriod?.dates[idx] || ''}
                          </span>
                        </div>

                        {/* Chọn nhanh số công: 1.0 | 0.5 | 0 (icon nhỏ) */}
                        <div className="grid grid-cols-3 gap-0.5 bg-slate-200/80 p-0.5 rounded">
                          <button
                            type="button"
                            onClick={() => handleDayWorkUnitsChange(idx, 1)}
                            className={`py-0.5 rounded font-black text-[10px] transition-all cursor-pointer flex items-center justify-center ${
                              isFullDay
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'text-slate-700 hover:bg-white'
                            }`}
                            title="1.0 công (Đủ 8h)"
                          >
                            1.0
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDayWorkUnitsChange(idx, 0.5)}
                            className={`py-0.5 rounded font-black text-[10px] transition-all cursor-pointer flex items-center justify-center ${
                              isHalfDay
                                ? 'bg-amber-500 text-white shadow-2xs'
                                : 'text-slate-700 hover:bg-white'
                            }`}
                            title="0.5 công (Nửa ca 4h)"
                          >
                            0.5
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDayWorkUnitsChange(idx, 0)}
                            className={`py-0.5 rounded font-bold text-[10px] transition-all cursor-pointer flex items-center justify-center ${
                              isOff
                                ? 'bg-slate-600 text-white shadow-2xs'
                                : 'text-slate-500 hover:bg-white'
                            }`}
                            title="Nghỉ (0 công)"
                          >
                            0
                          </button>
                        </div>

                        {/* TĂNG CA OT TRONG NGÀY (nhỏ gọn) */}
                        <div className="mt-1 pt-1 border-t border-slate-200/70 flex items-center justify-between gap-0.5">
                          <span className="text-[9px] text-slate-500 font-semibold">OT:</span>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleDayOTChange(idx, -1)}
                              className="w-4 h-4 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded text-[10px] font-black flex items-center justify-center cursor-pointer"
                            >
                              -
                            </button>
                            <span
                              className={`font-mono font-black text-[10px] px-0.5 ${
                                hasOT ? 'text-amber-800 bg-amber-100 rounded' : 'text-slate-600'
                              }`}
                            >
                              {day.otHours}h
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDayOTChange(idx, 1)}
                              className="w-4 h-4 bg-amber-200 hover:bg-amber-300 text-amber-950 rounded text-[10px] font-black flex items-center justify-center cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {/* Ghi chú ngắn */}
                        <input
                          type="text"
                          placeholder="Ghi chú..."
                          value={day.note || ''}
                          onChange={(e) => handleDayNoteChange(idx, e.target.value)}
                          className="mt-1 w-full text-[9px] px-1 py-0.5 bg-white border border-slate-200 rounded text-slate-700 placeholder-slate-400"
                        />
                      </div>
                    );
                  })}
                </div>

                {/* =================================================================== */}
                {/* BẢNG TỔNG HỢP CHẤM CÔNG KỲ HIỆN ĐẠI (BENTO CARDS) */}
                {/* =================================================================== */}
                <div className="bg-gradient-to-r from-sky-50 via-slate-50 to-emerald-50/40 border border-sky-300 p-3 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3 sm:gap-6">
                    <div className="bg-white p-2 rounded-lg border border-sky-200 shadow-2xs">
                      <span className="text-slate-500 text-[10px] block font-medium">
                        Tổng ngày công ({cycleType === '1_WEEK' ? 'Tuần' : 'Đợt 2 tuần'}):
                      </span>
                      <strong className="text-base font-black font-mono text-sky-950">
                        {form.actualWorkDays} công
                      </strong>
                    </div>

                    <div className="bg-white p-2 rounded-lg border border-amber-200 shadow-2xs">
                      <span className="text-slate-500 text-[10px] block font-medium">Tổng giờ tăng ca OT:</span>
                      <strong className="text-base font-black font-mono text-amber-900">
                        {form.overtimeHours} giờ OT (x1.5)
                      </strong>
                    </div>

                    <div className="bg-white p-2 rounded-lg border border-slate-200 shadow-2xs">
                      <span className="text-slate-500 text-[10px] block font-medium">Lương công nhật:</span>
                      <strong className="text-base font-black font-mono text-slate-900">
                        {formatNumberOnly(form.salaryByDays)} đ
                      </strong>
                    </div>

                    <div className="bg-white p-2 rounded-lg border border-amber-200 shadow-2xs">
                      <span className="text-slate-500 text-[10px] block font-medium">Tiền làm thêm OT:</span>
                      <strong className="text-base font-black font-mono text-amber-900">
                        {formatNumberOnly(form.overtimePay)} đ
                      </strong>
                    </div>
                  </div>

                  {/* Nút bấm tự tính tiền ăn ca theo số công */}
                  <button
                    type="button"
                    onClick={handleAutoCalcMeal}
                    className="px-3 py-2 bg-white hover:bg-sky-50 text-sky-900 border border-sky-300 rounded-xl font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                    title="Tự động tính tiền ăn: 30.000đ x Số ngày công"
                  >
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <span>Tự tính tiền ăn: {form.actualWorkDays} x 30k = {formatNumberOnly(form.actualWorkDays * 30000)} đ</span>
                  </button>
                </div>
              </div>
            )}

            {/* CÁC TRƯỜNG TÀI CHÍNH CHẤM CÔNG NGÀY: ĐƠN GIÁ NGÀY, NGÀY CÔNG, OT, PHỤ CẤP (CHỈ HIỂN THỊ CHO LƯƠNG 1 TUẦN / 2 TUẦN / THÁNG) */}
            {cycleType !== 'TEAM' && (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 text-xs pt-1">
                {/* Đơn giá ngày công */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-semibold text-slate-700">
                      Đơn giá ngày công *
                    </label>
                </div>
                <input
                  type="number"
                  step={10000}
                  min={0}
                  value={form.dailyRate}
                  onChange={(e) => updateField('dailyRate', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono font-bold text-sky-900"
                />
                <div className="flex flex-wrap gap-1 mt-1">
                  {[400000, 450000, 480000, 500000, 550000, 600000, 650000, 850000].map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => updateField('dailyRate', rate)}
                      className={`text-[10px] px-1.5 py-0.5 rounded cursor-pointer ${
                        form.dailyRate === rate
                          ? 'bg-sky-700 text-white font-bold'
                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-sky-100'
                      }`}
                    >
                      {rate / 1000}k
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-slate-500 mt-1 italic">
                  Đồng bộ thống nhất giữa Hồ sơ, Danh sách nhân viên và Bản lương.
                </p>
              </div>

              {/* Số ngày công thực tế */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Số ngày công thực tế (công) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={rawWorkDays !== null ? rawWorkDays : (form.actualWorkDays !== undefined ? String(form.actualWorkDays) : '0')}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (/^[0-9]*\.?[0-9]*$/.test(raw)) {
                      setRawWorkDays(raw);
                      if (raw !== '' && !raw.endsWith('.')) {
                        const parsed = parseFloat(raw);
                        if (!isNaN(parsed) && parsed >= 0) {
                          const validDays = Math.min(31, parsed);
                          const newTimesheet = createTimesheetForPeriod(activePeriod, validDays, form.overtimeHours || 0);
                          setTimesheet(newTimesheet);
                          setForm((prev) => {
                            const updated = { ...prev, actualWorkDays: validDays, weeklyTimesheet: newTimesheet };
                            return recomputeSeasonalWorkerPayroll(updated);
                          });
                        }
                      }
                    }
                  }}
                  onBlur={() => {
                    if (rawWorkDays !== null) {
                      const parsed = parseFloat(rawWorkDays);
                      const validDays = isNaN(parsed) ? 0 : Math.min(31, Math.max(0, parsed));
                      const newTimesheet = createTimesheetForPeriod(activePeriod, validDays, form.overtimeHours || 0);
                      setTimesheet(newTimesheet);
                      setForm((prev) => {
                        const updated = { ...prev, actualWorkDays: validDays, weeklyTimesheet: newTimesheet };
                        return recomputeSeasonalWorkerPayroll(updated);
                      });
                      setRawWorkDays(null);
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono font-bold text-slate-900 bg-white"
                />
                <div className="text-[10px] text-slate-500 mt-1">
                  {attendanceMode === 'WEEKLY_SHEET'
                    ? '✓ Đồng bộ trực tiếp với các thẻ chấm công ngày ở trên'
                    : 'Nhập tay số ngày công thực tế'}
                </div>
              </div>

              {/* Tổng giờ tăng ca (OT) */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Tổng giờ tăng ca OT (giờ)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={rawOT !== null ? rawOT : (form.overtimeHours !== undefined ? String(form.overtimeHours) : '0')}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (/^[0-9]*\.?[0-9]*$/.test(raw)) {
                      setRawOT(raw);
                      if (raw !== '' && !raw.endsWith('.')) {
                        const parsed = parseFloat(raw);
                        if (!isNaN(parsed) && parsed >= 0) {
                          const validOT = Math.min(200, parsed);
                          const newTimesheet = createTimesheetForPeriod(activePeriod, form.actualWorkDays || 0, validOT);
                          setTimesheet(newTimesheet);
                          setForm((prev) => {
                            const updated = { ...prev, overtimeHours: validOT, weeklyTimesheet: newTimesheet };
                            return recomputeSeasonalWorkerPayroll(updated);
                          });
                        }
                      }
                    }
                  }}
                  onBlur={() => {
                    if (rawOT !== null) {
                      const parsed = parseFloat(rawOT);
                      const validOT = isNaN(parsed) ? 0 : Math.min(200, Math.max(0, parsed));
                      const newTimesheet = createTimesheetForPeriod(activePeriod, form.actualWorkDays || 0, validOT);
                      setTimesheet(newTimesheet);
                      setForm((prev) => {
                        const updated = { ...prev, overtimeHours: validOT, weeklyTimesheet: newTimesheet };
                        return recomputeSeasonalWorkerPayroll(updated);
                      });
                      setRawOT(null);
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono font-bold text-amber-800"
                />
                <div className="text-[10px] text-slate-500 mt-1">
                  Hệ số 150%: Tiền OT = <strong>{formatNumberOnly(form.overtimePay)} đ</strong>
                </div>
              </div>

              {/* Tiền ăn trưa / ăn ca */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tiền ăn ca công trường (đ)</label>
                <input
                  type="number"
                  step={10000}
                  min={0}
                  value={form.mealAllowance}
                  onChange={(e) => updateField('mealAllowance', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono"
                />
                <div className="text-[10px] text-slate-500 mt-1">
                  Định mức: 30.000 đ/ngày làm việc
                </div>
              </div>

              {/* Phụ cấp xăng xe / an toàn */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Phụ cấp xăng xe / An toàn (đ)</label>
                <input
                  type="number"
                  step={10000}
                  min={0}
                  value={form.travelSafetyAllowance}
                  onChange={(e) => updateField('travelSafetyAllowance', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono"
                />
              </div>

              {/* Thưởng tiến độ / chuyên cần */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Thưởng tiến độ / Chuyên cần (đ)</label>
                <input
                  type="number"
                  step={10000}
                  min={0}
                  value={form.otherBonus}
                  onChange={(e) => updateField('otherBonus', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono"
                />
              </div>

              {/* Tạm ứng tại công trường */}
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tạm ứng tiền mặt tại CT (đ)</label>
                <input
                  type="number"
                  step={50000}
                  min={0}
                  value={form.advancePayment}
                  onChange={(e) => updateField('advancePayment', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-rose-300 rounded focus:ring-2 focus:ring-rose-500 font-mono text-rose-700 font-bold"
                />
              </div>

              {/* Cam kết thuế 08 & Thuế TNCN */}
              <div className="bg-slate-100 p-2.5 rounded-lg border border-slate-300">
                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800 mb-1">
                  <input
                    type="checkbox"
                    checked={form.hasTaxCommitment}
                    onChange={(e) => updateField('hasTaxCommitment', e.target.checked)}
                    className="w-4 h-4 text-sky-600 rounded focus:ring-sky-500"
                  />
                  <span>Đã có Cam kết 08/CK-TNCN</span>
                </label>
                <p className="text-[10px] text-slate-600">
                  {form.hasTaxCommitment
                    ? '✓ Miễn khấu trừ thuế TNCN 10% tại nguồn'
                    : '⚠ Khấu trừ 10% khi thu nhập từ 2.000.000đ trở lên'}
                </p>
              </div>
            </div>
            )}
          </div>

          {/* Nhóm 4: Hình thức nhận tiền & Thông tin thanh toán */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3 flex items-center gap-1.5 border-b pb-1 border-slate-200">
              <CreditCard className="w-4 h-4 text-sky-700" />
              <span>
                {cycleType === 'TEAM'
                  ? '4. Hình thức thanh toán lương Tổ Đội & Tài khoản ngân hàng'
                  : '4. Hình thức thanh toán lương tuần & Tài khoản ngân hàng'}
              </span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Phương thức nhận lương</label>
                <select
                  value={form.paymentMethod}
                  onChange={(e) => updateField('paymentMethod', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 bg-white font-semibold"
                >
                  <option value="BANK">Chuyển khoản Ngân hàng (ATM / VietQR)</option>
                  <option value="CASH">Nhận tiền mặt tại công trường</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Số tài khoản ngân hàng</label>
                <input
                  type="text"
                  value={form.bankAccount}
                  onChange={(e) => updateField('bankAccount', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500 font-mono font-bold"
                  placeholder="1903xxxxxxxx"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ngân hàng thụ hưởng</label>
                <input
                  type="text"
                  value={form.bankName}
                  onChange={(e) => updateField('bankName', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500"
                  placeholder="Vietcombank, MB Bank, Techcombank..."
                />
              </div>

              <div className="md:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">Ghi chú công việc / Hợp đồng khoán</label>
                <input
                  type="text"
                  value={form.notes || ''}
                  onChange={(e) => updateField('notes', e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded focus:ring-2 focus:ring-sky-500"
                  placeholder="Ghi chú chi tiết công việc hoặc điều khoản thanh toán..."
                />
              </div>
            </div>
          </div>

          {/* BẢNG TỔNG HỢP THU NHẬP & THỰC LĨNH TỨC THỜI */}
          <div className="bg-slate-50 border border-slate-300 p-4 rounded-xl flex flex-wrap items-center justify-between gap-4 text-xs shrink-0 shadow-2xs">
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <span className="text-slate-500 block text-[11px]">
                  {cycleType === 'TEAM' ? `Tổng lương các kỳ T${attendanceMonth}/${attendanceYear}:` : 'Tổng thu nhập (A):'}
                </span>
                <span className="font-bold text-slate-900 font-mono text-sm">
                  {formatNumberOnly(cycleType === 'TEAM' ? teamMonthSummary.totalIncome : form.totalIncome)} đ
                </span>
              </div>
              <div className="border-l border-slate-300 pl-4">
                <span className="text-slate-500 block text-[11px]">Thuế TNCN 10%:</span>
                <span
                  className={`font-bold font-mono text-sm ${
                    (cycleType === 'TEAM' ? teamMonthSummary.totalTax : form.personalIncomeTax) > 0
                      ? 'text-rose-600'
                      : 'text-slate-400'
                  }`}
                >
                  {formatNumberOnly(cycleType === 'TEAM' ? teamMonthSummary.totalTax : form.personalIncomeTax)} đ
                </span>
              </div>
              <div className="border-l border-slate-300 pl-4">
                <span className="text-slate-500 block text-[11px]">Tạm ứng tại CT:</span>
                <span className="font-bold text-rose-700 font-mono text-sm">
                  {formatNumberOnly(cycleType === 'TEAM' ? teamMonthSummary.totalAdvance : form.advancePayment)} đ
                </span>
              </div>
              <div className="border-l border-slate-300 pl-4">
                <span className="text-slate-500 block text-[11px]">Tổng giảm trừ (B):</span>
                <span className="font-bold text-rose-800 font-mono text-sm">
                  {formatNumberOnly(cycleType === 'TEAM' ? teamMonthSummary.totalDeductions : form.totalDeductions)} đ
                </span>
              </div>
            </div>

            <div className="bg-emerald-50 border-2 border-emerald-400 px-5 py-2.5 rounded-xl text-right shadow-xs">
              <span className="text-[11px] font-bold text-emerald-800 block uppercase">
                {cycleType === 'TEAM'
                  ? `TỔNG THỰC LĨNH T${attendanceMonth}/${attendanceYear}:`
                  : 'THỰC LĨNH THANH TOÁN:'}
              </span>
              <span className="text-lg font-black text-emerald-700 font-mono">
                {formatNumberOnly(cycleType === 'TEAM' ? teamMonthSummary.totalNet : form.netSalary)} VNĐ
              </span>
            </div>
          </div>

          {/* Buttons Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {/* Nút in nhanh trực tiếp */}
              <button
                type="button"
                onClick={handleDirectPrint}
                className="px-4 py-2 text-xs font-bold text-slate-800 bg-amber-400 hover:bg-amber-300 rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer"
                title="In phiếu thanh toán tiền công tuần (Mẫu 03-LĐTL)"
              >
                <Printer className="w-4 h-4" />
                <span>In phiếu lương tuần</span>
              </button>

              {/* Nút xóa công nhân khi đang ở chế độ chỉnh sửa hồ sơ */}
              {isEditing && onDelete && worker && (
                <div>
                  {!isConfirmingDelete ? (
                    <button
                      type="button"
                      onClick={() => setIsConfirmingDelete(true)}
                      className="px-3.5 py-2 text-xs font-semibold text-rose-600 hover:text-rose-800 hover:bg-rose-50 border border-rose-300 rounded-lg flex items-center gap-1.5 transition cursor-pointer"
                      title="Xóa công nhân này khỏi danh sách thời vụ"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                      <span>Xóa công nhân này</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 bg-rose-50 border border-rose-300 px-3 py-1.5 rounded-lg">
                      <span className="text-xs font-bold text-rose-800">Xác nhận xóa?</span>
                      <button
                        type="button"
                        onClick={() => {
                          onDelete(worker.id);
                          onClose();
                        }}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded text-xs transition cursor-pointer"
                      >
                        Đồng ý xóa
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsConfirmingDelete(false)}
                        className="px-2 py-1 text-slate-600 hover:bg-slate-200 rounded text-xs transition cursor-pointer"
                      >
                        Hủy
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-bold text-white bg-[#0f3d64] hover:bg-[#1a5b94] rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{isEditing ? 'Lưu thay đổi hồ sơ' : 'Thêm công nhân thời vụ'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
