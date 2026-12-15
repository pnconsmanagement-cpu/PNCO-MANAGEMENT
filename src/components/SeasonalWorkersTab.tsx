import { AutoSaveBadge } from './AutoSaveBadge';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import DebouncedSearchInput from './DebouncedSearchInput';
import {
  HardHat,
  Search,
  Filter,
  Plus,
  Download,
  Printer,
  Edit2,
  Trash2,
  FileText,
  Building,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RotateCcw,
  DollarSign,
  Clock,
  CreditCard,
  Banknote,
  ShieldCheck,
  Eye,
  Phone,
  ExternalLink,
  FileDown,
  Calendar,
  CheckSquare,
  Square,
  Sliders,
  X,
  ChevronRight,
  UserCheck,
  Sparkles,
  Layers,
  ArrowRightLeft,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ListOrdered,
  Smartphone,
  QrCode,
  Users,
  Save,
} from 'lucide-react';
import { loadXLSX } from '../utils/lazyLibs';
import { SeasonalWorker, CompanyConfig, SeasonalCycleType, PayrollPeriodOption, Project, SalaryAdvance } from '../types';
import { initialProjects } from '../data/mockProjectsAndTeams';
import { SeasonalWorkerModal } from './SeasonalWorkerModal';
import { SeasonalWorkerReceiptModal } from './SeasonalWorkerReceiptModal';
import { MobileAttendanceShareModal } from './MobileAttendanceShareModal';
import { MonthYearPicker } from './MonthYearPicker';
import { formatNumberOnly, numberToVietnameseWords } from '../utils/numberToVietnameseWords';
import {
  initialSeasonalWorkers,
  recomputeSeasonalWorkerPayroll,
  getWeeksForMonth,
  getPayrollPeriods,
  getWorkerForPeriod,
  recordWorkerPeriod,
} from '../data/mockSeasonalWorkers';
import {
  printSeasonalWorkerReceipt,
  printSeasonalWorkersBatchPayroll,
  openSeasonalWorkersBatchInNewTab,
  downloadSeasonalWorkersBatchHTML,
} from '../utils/printPayrollReceipt';
import { searchIncludes } from '../utils/searchText';
import {
  SEASONAL_TRADE_CATEGORIES,
  skillLevelForTradeCategory,
  isStandardTradeCategory,
  getSeasonalTeamNames,
} from '../utils/seasonalTeams';

export type WorkerSortField = 'default' | 'code' | 'name' | 'dailyRate' | 'actualWorkDays' | 'netSalary';
export type SortDirection = 'asc' | 'desc';

interface SeasonalWorkersTabProps {
  workers: SeasonalWorker[];
  projects?: Project[];
  salaryAdvances?: SalaryAdvance[];
  config: CompanyConfig;
  onChangeMonthYear?: (month: number, year: number) => void;
  onUpdateWorker: (worker: SeasonalWorker) => void;
  onAddWorker: (worker: SeasonalWorker) => void;
  onDeleteWorker: (id: string) => void;
  onDeleteBatchWorkers?: (ids: string[]) => void;
  onClearAllWorkers?: () => void;
  onResetWorkers: () => void;
  onReorderWorkers?: (workers: SeasonalWorker[]) => void;
  onOpenMobileView?: (workerCode?: string) => void;
  onGoToPermanentEmployees?: () => void;
  onGoToSeasonalAttendance?: () => void;
  onGoToSeasonalPayroll?: () => void;
  onSaveData?: () => Promise<boolean | void> | boolean | void;
  hasUnsavedChanges?: boolean;
  isSavingData?: boolean;
  onUpdateTeamNames?: (names: string[]) => void; // Lưu danh sách Tên Tổ Đội (dùng chung mọi máy)
}

export const SeasonalWorkersTab: React.FC<SeasonalWorkersTabProps> = ({
  workers,
  projects: propProjects,
  salaryAdvances,
  config,
  onChangeMonthYear,
  onUpdateWorker,
  onAddWorker,
  onDeleteWorker,
  onDeleteBatchWorkers,
  onClearAllWorkers,
  onResetWorkers,
  onReorderWorkers,
  onOpenMobileView,
  onGoToPermanentEmployees,
  onGoToSeasonalAttendance,
  onGoToSeasonalPayroll,
  onSaveData,
  hasUnsavedChanges = false,
  isSavingData = false,
  onUpdateTeamNames,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTeam, setSelectedTeam] = useState('ALL');
  const [isTeamManagerOpen, setIsTeamManagerOpen] = useState(false);
  const [teamDraftName, setTeamDraftName] = useState('');
  const [renamingTeam, setRenamingTeam] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [selectedProject, setSelectedProject] = useState('ALL');
  const [selectedTrade, setSelectedTrade] = useState('ALL');
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<'ALL' | 'BANK' | 'CASH'>('ALL');
  const [selectedTaxFilter, setSelectedTaxFilter] = useState<'ALL' | 'HAS_COMMITMENT' | 'NO_COMMITMENT'>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<'ALL' | 'ACTIVE' | 'COMPLETED' | 'PAUSED'>('ALL');
  const [attendanceFilter, setAttendanceFilter] = useState<'ALL' | 'PARTICIPATING' | 'NOT_PARTICIPATING'>('ALL');
  const [selectedWorkerCycleFilter, setSelectedWorkerCycleFilter] = useState<'ALL' | '1_WEEK' | '2_WEEKS' | '1_MONTH' | 'TEAM'>('ALL');

  // Lựa chọn Chu kỳ thanh toán: Mặc định '1_MONTH' (Cả tháng) để khớp 100% với 2.2 Bản Chấm Công & 2.3 Bản Lương
  const [cycleType, setCycleType] = useState<SeasonalCycleType>(() => {
    const saved = localStorage.getItem('seasonal_payroll_cycle_type_v2');
    if (saved === '1_WEEK') return '1_WEEK';
    if (saved === '2_WEEKS') return '2_WEEKS';
    return '1_MONTH';
  });

  const currentMonth = config.month || 11;
  const currentYear = config.year || 2026;

  // Danh sách các kỳ thanh toán sinh tự động theo Chu kỳ (1 tuần, 2 tuần hoặc cả tháng)
  const payrollPeriods = useMemo(() => {
    return getPayrollPeriods(currentYear, currentMonth, cycleType);
  }, [currentYear, currentMonth, cycleType]);

  // Kỳ đang được chọn (Mặc định M1 cho Cả tháng)
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>(() => {
    const saved = localStorage.getItem('seasonal_payroll_cycle_type_v2');
    if (saved === '1_WEEK') return 'W1';
    if (saved === '2_WEEKS') return 'BI1';
    return 'M1';
  });

  // Tự động kiểm tra và căn chỉnh selectedPeriodId nếu đổi tháng hoặc đổi chu kỳ
  useEffect(() => {
    if (!payrollPeriods.some((p) => p.id === selectedPeriodId)) {
      setSelectedPeriodId(payrollPeriods[0]?.id || (cycleType === '1_MONTH' ? 'M1' : cycleType === '2_WEEKS' ? 'BI1' : 'W1'));
    }
  }, [payrollPeriods, selectedPeriodId, cycleType]);

  // Đối tượng kỳ đang chọn hiện tại
  const currentPeriodOption: PayrollPeriodOption = useMemo(() => {
    return payrollPeriods.find((p) => p.id === selectedPeriodId) || payrollPeriods[0];
  }, [payrollPeriods, selectedPeriodId]);

  // Chuyển đổi chu kỳ lương
  const handleCycleTypeChange = (newType: SeasonalCycleType) => {
    setCycleType(newType);
    localStorage.setItem('seasonal_payroll_cycle_type_v2', newType);
    const newPeriods = getPayrollPeriods(currentYear, currentMonth, newType);
    setSelectedPeriodId(newPeriods[0]?.id || (newType === '1_MONTH' ? 'M1' : newType === '2_WEEKS' ? 'BI1' : 'W1'));
    showToast(
      newType === '1_WEEK'
        ? 'Đã chuyển sang chu kỳ: Lương 1 tuần (Tuần 1, Tuần 2...)'
        : newType === '2_WEEKS'
        ? 'Đã chuyển sang chu kỳ: Lương 2 tuần (Đợt 1: 01-15, Đợt 2: 16-cuối tháng)'
        : 'Đã chuyển sang chu kỳ: Lương Cả Tháng — Đồng bộ 100% với 2.2 Bản Chấm Công & 2.3 Bản Lương!'
    );
  };

  // Chế độ sửa nhanh trực tiếp trên bảng (Bật sẵn mặc định để thao tác nhanh)
  const [isQuickEditMode, setIsQuickEditMode] = useState(true);

  // Trạng thái Sắp xếp danh sách (Đảm bảo 2 máy tính luôn hiển thị thứ tự giống hệt nhau)
  const [sortField, setSortField] = useState<WorkerSortField>('default');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const handleToggleSort = (field: WorkerSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const handleNormalizeOrder = (mode: 'code' | 'name' = 'code') => {
    const sorted = [...workers].sort((a, b) => {
      if (mode === 'name') {
        return (a.fullName || '').localeCompare(b.fullName || '', 'vi', { sensitivity: 'base' });
      }
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
    });

    const updated = sorted.map((w, index) => ({
      ...w,
      sortOrder: index + 1,
    }));

    if (onReorderWorkers) {
      onReorderWorkers(updated);
    } else {
      updated.forEach((w) => onUpdateWorker(w));
    }
    setSortField('default');
    setSortDirection('asc');
    showToast(
      mode === 'code'
        ? 'Đã chuẩn hóa STT cố định theo Mã thợ (PNC-TV01, PNC-TV02...) và lưu lên Cloud cho tất cả thiết bị!'
        : 'Đã chuẩn hóa STT cố định theo Họ tên (A-Z) và lưu lên Cloud cho tất cả thiết bị!'
    );
  };

  // Chọn nhiều dòng để xóa/in hàng loạt
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);

  // Modals state
  const [editingWorker, setEditingWorker] = useState<SeasonalWorker | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [viewingReceiptWorker, setViewingReceiptWorker] = useState<SeasonalWorker | null>(null);
  const [batchPrintNotice, setBatchPrintNotice] = useState(false);
  const [isMobileShareOpen, setIsMobileShareOpen] = useState(false);
  const [selectedWorkerIdForShare, setSelectedWorkerIdForShare] = useState<string | null>(null);

  // In-app Confirmation Dialogs
  const [workerToDelete, setWorkerToDelete] = useState<SeasonalWorker | null>(null);
  const [isBatchDeleting, setIsBatchDeleting] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isClearAllConfirming, setIsClearAllConfirming] = useState(false);

  // Toast feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
  };

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => {
      setToastMessage(null);
    }, 3500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // Giữ editingWorker luôn cập nhật với dữ liệu mới nhất khi có đồng bộ từ xa (Realtime Cloud)
  useEffect(() => {
    if (editingWorker && isFormOpen) {
      const fresh = workers.find((w) => w.id === editingWorker.id || w.code === editingWorker.code);
      if (fresh) {
        setEditingWorker(fresh);
      }
    }
  }, [workers, isFormOpen]);

  // Bộ đệm gõ phím số ngày công để không bị giật hoặc snap về 0 khi xóa
  const [rowDaysBuffer, setRowDaysBuffer] = useState<Record<string, string>>({});

  // CÔNG NHÂN TẠI KỲ HIỆN TẠI:
  // Nếu kỳ này chưa chấm, actualWorkDays = 0, OT = 0, không tự động mang số ngày công của tuần trước sang!
  const workersInCurrentPeriod = useMemo(() => {
    if (!currentPeriodOption) return workers;
    return workers.map((w) => getWorkerForPeriod(w, currentPeriodOption, salaryAdvances));
  }, [workers, currentPeriodOption, salaryAdvances]);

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
  }, [propProjects]);

  // Danh sách công trình độc nhất (gộp từ Bản Dự Án + công trình đang gán trên thợ)
  const projects = useMemo(() => {
    const set = new Set<string>();
    availableProjects.forEach((p) => {
      if (p.name) set.add(p.name);
    });
    workers.forEach((w) => {
      if (w.project) set.add(w.project);
    });
    return Array.from(set);
  }, [availableProjects, workers]);

  // Danh sách phân loại nghề: 4 nhóm chuẩn trước, sau đó các nghề cũ chưa phân loại
  const trades = useMemo(() => {
    const others = new Set<string>();
    workers.forEach((w) => {
      if (w.trade && !isStandardTradeCategory(w.trade)) others.add(w.trade);
    });
    return [...SEASONAL_TRADE_CATEGORIES, ...Array.from(others).sort()];
  }, [workers]);

  // Danh sách Tên Tổ Đội do người dùng tự đặt (lưu trong cấu hình công ty)
  const teamNames = useMemo(() => getSeasonalTeamNames(config), [config]);

  // Bộ lọc tổ đội: danh sách đặt tên + các tên cũ còn gán trên thợ
  const teamFilterOptions = useMemo(() => {
    const extra = new Set<string>();
    workers.forEach((w) => {
      if (w.teamName && !teamNames.includes(w.teamName)) extra.add(w.teamName);
    });
    return [...teamNames, ...Array.from(extra).sort()];
  }, [teamNames, workers]);

  const saveTeamNames = (names: string[]) => {
    onUpdateTeamNames?.(names);
  };

  const handleAddTeamName = (rawName: string) => {
    const name = rawName.trim();
    if (!name) return;
    if (teamNames.some((t) => t.toLowerCase() === name.toLowerCase())) return;
    saveTeamNames([...teamNames, name]);
  };

  const handleRenameTeam = (oldName: string, rawNewName: string) => {
    const newName = rawNewName.trim();
    if (!newName || newName === oldName) return;
    if (teamNames.some((t) => t !== oldName && t.toLowerCase() === newName.toLowerCase())) {
      showToast(`Tổ đội "${newName}" đã có trong danh sách.`);
      return;
    }
    saveTeamNames(teamNames.map((t) => (t === oldName ? newName : t)));
    // Đổi tên cho mọi công nhân đang thuộc tổ đội cũ
    let moved = 0;
    workers.forEach((w) => {
      if (w.teamName === oldName) {
        onUpdateWorker({ ...w, teamName: newName, updatedAt: Date.now() });
        moved += 1;
      }
    });
    if (selectedTeam === oldName) setSelectedTeam(newName);
    showToast(`Đã đổi "${oldName}" thành "${newName}"${moved ? ` cho ${moved} công nhân` : ''} — Nhấn "Lưu Data" để lưu!`);
  };

  const handleRemoveTeam = (name: string) => {
    saveTeamNames(teamNames.filter((t) => t !== name));
    if (selectedTeam === name) setSelectedTeam('ALL');
  };

  const handleMoveTeam = (name: string, delta: number) => {
    const idx = teamNames.indexOf(name);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= teamNames.length) return;
    const next = [...teamNames];
    [next[idx], next[target]] = [next[target], next[idx]];
    saveTeamNames(next);
  };

  // Lọc danh sách công nhân theo kỳ hiện tại
  const filteredWorkers = useMemo(() => {
    const list = workersInCurrentPeriod.filter((w) => {
      // 1. Tìm kiếm text
      if (searchTerm.trim()) {
        const term = searchTerm.toLowerCase();
        const match =
          searchIncludes(w.fullName, term) ||
          searchIncludes(w.code, term) ||
          w.phone.includes(term) ||
          w.idCard.includes(term) ||
          searchIncludes(w.trade, term) ||
          searchIncludes(w.project, term) ||
          searchIncludes(w.teamName, term);
        if (!match) return false;
      }

      // 2. Dự án
      if (selectedProject !== 'ALL' && w.project !== selectedProject) return false;

      // 3. Nghề nghiệp
      if (selectedTrade !== 'ALL' && w.trade !== selectedTrade) return false;

      // 3b. Tổ đội
      if (selectedTeam === '__NONE__' && w.teamName) return false;
      if (selectedTeam !== 'ALL' && selectedTeam !== '__NONE__' && w.teamName !== selectedTeam) return false;

      // 4. Hình thức nhận tiền
      if (selectedPaymentMethod !== 'ALL' && w.paymentMethod !== selectedPaymentMethod) return false;

      // 5. Cam kết 08
      if (selectedTaxFilter === 'HAS_COMMITMENT' && !w.hasTaxCommitment) return false;
      if (selectedTaxFilter === 'NO_COMMITMENT' && w.hasTaxCommitment) return false;

      // 6. Trạng thái
      if (selectedStatus !== 'ALL' && w.status !== selectedStatus) return false;

      // 7. Lọc Tham gia chấm công / Chưa chấm công
      const isParticipating = (w.actualWorkDays || 0) > 0 || (w.overtimeHours || 0) > 0;
      if (attendanceFilter === 'PARTICIPATING' && !isParticipating) return false;
      if (attendanceFilter === 'NOT_PARTICIPATING' && isParticipating) return false;

      // 8. Chu kỳ tính lương của thợ (1 tuần hoặc 2 tuần)
      if (selectedWorkerCycleFilter !== 'ALL') {
        const workerCycle = w.payrollCycleType || '1_MONTH';
        if (workerCycle !== selectedWorkerCycleFilter) return false;
      }

      return true;
    });

    // Sắp xếp nhất quán tuyệt đối giữa 2 máy tính:
    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'code') {
        cmp = (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
      } else if (sortField === 'name') {
        cmp = (a.fullName || '').localeCompare(b.fullName || '', 'vi', { sensitivity: 'base' });
      } else if (sortField === 'dailyRate') {
        cmp = (a.dailyRate || 0) - (b.dailyRate || 0);
      } else if (sortField === 'actualWorkDays') {
        cmp = (a.actualWorkDays || 0) - (b.actualWorkDays || 0);
      } else if (sortField === 'netSalary') {
        cmp = (a.netSalary || 0) - (b.netSalary || 0);
      } else {
        // Mặc định 'default':
        // 1. Ưu tiên sortOrder được gán cố định
        // 2. Tự nhiên theo mã thợ: PNC-TV01 < PNC-TV02 < PNC-TV03 < ... < PNC-TV13
        if (typeof a.sortOrder === 'number' && typeof b.sortOrder === 'number' && a.sortOrder !== b.sortOrder) {
          cmp = a.sortOrder - b.sortOrder;
        } else {
          cmp = (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
        }
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [
    workersInCurrentPeriod,
    searchTerm,
    selectedProject,
    selectedTrade,
    selectedTeam,
    selectedPaymentMethod,
    selectedTaxFilter,
    selectedStatus,
    attendanceFilter,
    selectedWorkerCycleFilter,
    sortField,
    sortDirection,
  ]);

  // Thống kê tổng hợp tại kỳ hiện tại
  const stats = useMemo(() => {
    const totalWorkers = workersInCurrentPeriod.length;
    const activeWorkers = workersInCurrentPeriod.filter((w) => (w.status || 'ACTIVE') === 'ACTIVE').length;
    const totalWorkDays = workersInCurrentPeriod.reduce((sum, w) => sum + (w.actualWorkDays || 0), 0);
    const totalOvertimeHours = workersInCurrentPeriod.reduce((sum, w) => sum + (w.overtimeHours || 0), 0);
    const totalSalaryByDays = workersInCurrentPeriod.reduce((sum, w) => sum + (w.salaryByDays || 0), 0);
    const totalOvertimePay = workersInCurrentPeriod.reduce((sum, w) => sum + (w.overtimePay || 0), 0);
    const totalIncome = workersInCurrentPeriod.reduce((sum, w) => sum + (w.totalIncome || 0), 0);
    const totalTax = workersInCurrentPeriod.reduce((sum, w) => sum + (w.personalIncomeTax || 0), 0);
    const totalAdvance = workersInCurrentPeriod.reduce((sum, w) => sum + (w.advancePayment || 0), 0);
    const totalNet = workersInCurrentPeriod.reduce((sum, w) => sum + (w.netSalary || 0), 0);
    const totalBankPay = workersInCurrentPeriod.filter((w) => w.paymentMethod === 'BANK').reduce((sum, w) => sum + w.netSalary, 0);
    const totalCashPay = workersInCurrentPeriod.filter((w) => w.paymentMethod === 'CASH').reduce((sum, w) => sum + w.netSalary, 0);

    // Đếm số thợ đang tham gia chấm công trong kỳ này
    const recordedWorkersCount = workersInCurrentPeriod.filter(
      (w) => (w.status || 'ACTIVE') === 'ACTIVE' && ((w.actualWorkDays || 0) > 0 || (w.overtimeHours || 0) > 0)
    ).length;

    return {
      totalWorkers,
      activeWorkers,
      recordedWorkersCount,
      totalWorkDays,
      totalOvertimeHours,
      totalSalaryByDays,
      totalOvertimePay,
      totalIncome,
      totalTax,
      totalAdvance,
      totalNet,
      totalBankPay,
      totalCashPay,
    };
  }, [workersInCurrentPeriod]);

  // Quản lý chọn / bỏ chọn hàng loạt
  const allFilteredSelected =
    filteredWorkers.length > 0 &&
    filteredWorkers.every((w) => selectedWorkerIds.includes(w.id));

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      const filteredIds = new Set(filteredWorkers.map((w) => w.id));
      setSelectedWorkerIds((prev) => prev.filter((id) => !filteredIds.has(id)));
    } else {
      const currentSet = new Set(selectedWorkerIds);
      filteredWorkers.forEach((w) => currentSet.add(w.id));
      setSelectedWorkerIds(Array.from(currentSet));
    }
  };

  const handleToggleSelectWorker = (id: string) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // Cập nhật nhanh một thuộc tính của công nhân trong KỲ ĐANG CHỌN
  // Tự động lưu vào periodRecords của kỳ đó và monthlyAttendance[monthKey] để đồng bộ 100% với 2.2 Bản Chấm Công & 2.3 Bản Lương!
  const handleQuickUpdate = (worker: SeasonalWorker, patch: Partial<SeasonalWorker>) => {
    const original = workers.find((w) => w.id === worker.id) || worker;
    const updated = recordWorkerPeriod(original, currentPeriodOption, patch);
    onUpdateWorker(updated);
  };

  // Bật / tắt trạng thái "Tham gia chấm công" cho 1 công nhân thời vụ
  // Khi bật -> Tự động chấm đủ công chuẩn của kỳ (26 công cho cả tháng, 13 công cho 2 tuần, 6 công cho 1 tuần) và nhảy lương ngay trên 2.3 Bản Lương
  // Khi tắt -> Đặt về 0 công, 0 OT, 0 đ trên Bản Lương
  const handleToggleAttendanceParticipation = (worker: SeasonalWorker) => {
    const isCurrentlyParticipating = (worker.actualWorkDays || 0) > 0 || (worker.overtimeHours || 0) > 0;
    const standardDays =
      currentPeriodOption.cycleType === '1_WEEK'
        ? 6
        : currentPeriodOption.cycleType === '2_WEEKS'
        ? Math.min(13, currentPeriodOption.maxStandardDays)
        : 26;

    const original = workers.find((w) => w.id === worker.id) || worker;
    if (isCurrentlyParticipating) {
      const mStr = String(currentMonth).padStart(2, '0');
      const monthKey = `${currentYear}-${mStr}`;
      const cleared = recordWorkerPeriod(original, currentPeriodOption, {
        actualWorkDays: 0,
        overtimeHours: 0,
        mealAllowance: 0,
        selectedForAttendance: false,
      });
      // Xóa luôn các ngày trong monthlyAttendance[monthKey] để Lịch di động & Timeline 2.2 cũng về 0 công
      cleared.monthlyAttendance = {
        ...(cleared.monthlyAttendance || {}),
        [monthKey]: {
          monthKey,
          month: currentMonth,
          year: currentYear,
          totalWorkDays: 0,
          totalOtHours: 0,
          days: {},
          lastSubmittedAt: new Date().toISOString(),
          submittedBy: 'ADMIN',
        },
      };
      onUpdateWorker(cleared);
      showToast(`Đã chuyển ${worker.fullName} sang "Chưa chấm công" (0 công) — Nhấn "Lưu Data" để lưu!`);
    } else {
      const activated = recordWorkerPeriod(original, currentPeriodOption, {
        status: 'ACTIVE',
        actualWorkDays: standardDays,
        mealAllowance: original.mealAllowance || 0,
        selectedForAttendance: true,
      });
      onUpdateWorker(activated);
      showToast(
        `Đã bật "Tham gia chấm công" (${standardDays} công) cho ${worker.fullName} — 2.2 Bản Chấm Công & 2.3 Bản Lương đã tự động nhảy lương!`
      );
    }
  };

  // Chuyển đổi trạng thái Đang làm việc (ACTIVE) <-> Đã nghỉ / Xong việc (COMPLETED)
  // Theo đúng yêu cầu: Chỉ có nhân viên đang làm việc (ACTIVE) mới hiện lên Bản Chấm Công, Bản Lương và Bản Ứng Lương
  const handleToggleWorkerStatus = (worker: SeasonalWorker) => {
    const original = workers.find((w) => w.id === worker.id) || worker;
    const nextStatus = (worker.status || 'ACTIVE') === 'ACTIVE' ? 'COMPLETED' : 'ACTIVE';
    const updated = recordWorkerPeriod(original, currentPeriodOption, {
      status: nextStatus,
    });
    onUpdateWorker(updated);
    showToast(
      nextStatus === 'ACTIVE'
        ? `Đã chuyển ${worker.fullName} sang "Đang làm việc" — Đã hiển thị trên 2.2 Bản Chấm Công, 2.3 Bản Lương & 2.4 Bản Ứng Lương!`
        : `Đã chuyển ${worker.fullName} sang "Đã nghỉ / Xong việc" — Đã ẩn khỏi Bản Chấm Công, Bản Lương & Bản Ứng Lương.`
    );
  };

  // Thay đổi nhanh số ngày công
  const handleQuickAdjustDays = (worker: SeasonalWorker, delta: number) => {
    const currentDays = worker.actualWorkDays || 0;
    const maxDays = currentPeriodOption.maxStandardDays + 5;
    const newDays = Math.max(0, Math.min(maxDays, Number((currentDays + delta).toFixed(1))));
    handleQuickUpdate(worker, { actualWorkDays: newDays });
  };

  // Tiện ích 1: Chấm đủ công tiêu chuẩn (26 ngày cho cả tháng, 6 ngày cho 1 tuần, hoặc 13 ngày cho 2 tuần)
  const handleBatchFillFullDays = () => {
    const targetIds =
      selectedWorkerIds.length > 0
        ? new Set(selectedWorkerIds)
        : new Set(filteredWorkers.filter((w) => (w.status || 'ACTIVE') === 'ACTIVE').map((w) => w.id));

    const standardDays =
      currentPeriodOption.cycleType === '1_WEEK'
        ? 6
        : currentPeriodOption.cycleType === '2_WEEKS'
        ? Math.min(13, currentPeriodOption.maxStandardDays)
        : 26;

    workers.forEach((w) => {
      if (targetIds.has(w.id)) {
        const updated = recordWorkerPeriod(w, currentPeriodOption, {
          status: 'ACTIVE',
          actualWorkDays: standardDays,
          mealAllowance: w.mealAllowance || 0,
          selectedForAttendance: true,
        });
        onUpdateWorker(updated);
      }
    });

    showToast(
      `Đã bật "Tham gia chấm công" (${standardDays} công - ${currentPeriodOption.shortLabel}) cho ${targetIds.size} thợ — 2.2 Bản Chấm Công & 2.3 Bản Lương đã đồng bộ!`
    );
  };

  // Tiện ích 2: Xóa trắng ngày công kỳ này để chấm lại từ đầu (0 công)
  const handleBatchClearDays = () => {
    const targetIds =
      selectedWorkerIds.length > 0
        ? new Set(selectedWorkerIds)
        : new Set(filteredWorkers.map((w) => w.id));

    const mStr = String(currentMonth).padStart(2, '0');
    const monthKey = `${currentYear}-${mStr}`;

    workers.forEach((w) => {
      if (targetIds.has(w.id)) {
        const updated = recordWorkerPeriod(w, currentPeriodOption, {
          actualWorkDays: 0,
          overtimeHours: 0,
          mealAllowance: 0,
          advancePayment: 0,
          selectedForAttendance: false,
        });
        updated.monthlyAttendance = {
          ...(updated.monthlyAttendance || {}),
          [monthKey]: {
            monthKey,
            month: currentMonth,
            year: currentYear,
            totalWorkDays: 0,
            totalOtHours: 0,
            days: {},
            lastSubmittedAt: new Date().toISOString(),
            submittedBy: 'ADMIN',
          },
        };
        onUpdateWorker(updated);
      }
    });

    showToast(`Đã đặt lại 0 công ("Chưa chấm công") cho ${targetIds.size} thợ tại ${currentPeriodOption.shortLabel} — Nhấn "Lưu Data" để lưu!`);
  };

  // Xuất Excel bảng kê chi trả theo đúng kỳ đang chọn
  const handleExportExcel = async () => {
    const XLSX = await loadXLSX();
    const dataToExport = filteredWorkers.map((w, index) => ({
      STT: index + 1,
      'Mã thợ': w.code,
      'Họ và tên': w.fullName,
      'Nghề nghiệp': w.trade,
      'Bậc thợ': w.skillLevel,
      'Tên tổ đội': w.teamName,
      'Chỉ huy trưởng': w.teamLeader,
      'Công trình': w.project,
      SĐT: w.phone,
      CCCD: w.idCard,
      'Chu kỳ thanh toán':
        (w.payrollCycleType || '1_MONTH') === 'TEAM'
          ? 'Tổ Đội (Theo kỳ)'
          : (w.payrollCycleType || '1_MONTH') === '1_WEEK'
          ? 'Lương 1 tuần'
          : (w.payrollCycleType || '1_MONTH') === '2_WEEKS'
          ? 'Lương 2 tuần'
          : 'Lương tháng',
      'Kỳ thanh toán': currentPeriodOption.label,
      'Thời gian': currentPeriodOption.dates.length > 0 ? `${currentPeriodOption.dates[0]} - ${currentPeriodOption.dates[currentPeriodOption.dates.length - 1]}` : currentPeriodOption.label,
      'Đơn giá ngày (VNĐ)': (w.payrollCycleType || '1_MONTH') === 'TEAM' ? 'Theo kỳ Tổ Đội' : w.dailyRate,
      'Số ngày công': (w.payrollCycleType || '1_MONTH') === 'TEAM' ? 'Không chấm công' : w.actualWorkDays,
      'Lương theo công (VNĐ)': w.salaryByDays,
      'Giờ OT (h)': w.overtimeHours,
      'Tiền OT (VNĐ)': w.overtimePay,
      'Phụ cấp ăn ca (VNĐ)': w.mealAllowance,
      'Phụ cấp đi lại/Thưởng (VNĐ)': w.travelSafetyAllowance + w.otherBonus,
      'TỔNG THU NHẬP (VNĐ)': w.totalIncome,
      'Cam kết 08 (Miễn thuế)': w.hasTaxCommitment ? 'CÓ (Miễn 10%)' : 'KHÔNG (Trừ 10%)',
      'Thuế TNCN 10% (VNĐ)': w.personalIncomeTax,
      'Tạm ứng tại CT (VNĐ)': w.advancePayment,
      'THỰC LĨNH CHI TRẢ (VNĐ)': w.netSalary,
      'Hình thức nhận': w.paymentMethod === 'BANK' ? 'Chuyển khoản ATM' : 'Tiền mặt tại công trường',
      'Số tài khoản': w.bankAccount,
      'Ngân hàng': w.bankName,
      'Trạng thái': w.status === 'ACTIVE' ? 'Đang thi công' : w.status === 'COMPLETED' ? 'Hoàn thành' : 'Tạm ngưng',
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BangKeLuongThoiVu');
    XLSX.writeFile(
      wb,
      `Bang_Ke_Chi_Tra_Luong_${currentPeriodOption.id}_Thang_${currentMonth}_${currentYear}.xlsx`
    );
    showToast(`Đã xuất file Excel bảng kê chi trả ${currentPeriodOption.shortLabel} thành công!`);
  };

  // In bảng ký nhận tiền công của kỳ đang chọn
  const handlePrintPayrollSheet = () => {
    printSeasonalWorkersBatchPayroll(
      filteredWorkers,
      config,
      selectedProject,
      () => {
        setBatchPrintNotice(true);
      },
      currentPeriodOption.label
    );
  };

  // Mở tab mới độc lập để in bảng kê
  const handleOpenBatchNewTab = () => {
    openSeasonalWorkersBatchInNewTab(
      filteredWorkers,
      config,
      selectedProject,
      currentPeriodOption.label
    );
  };

  // Tải file HTML bảng kê
  const handleDownloadBatchHTML = () => {
    downloadSeasonalWorkersBatchHTML(
      filteredWorkers,
      config,
      selectedProject,
      currentPeriodOption.label
    );
  };

  // In các phiếu lương của các công nhân được chọn
  const handlePrintSelectedWorkers = () => {
    const selectedList = filteredWorkers.filter((w) => selectedWorkerIds.includes(w.id));
    if (selectedList.length === 0) return;
    printSeasonalWorkersBatchPayroll(
      selectedList,
      config,
      selectedProject,
      () => {
        setBatchPrintNotice(true);
      },
      currentPeriodOption.label
    );
  };

  return (
    <div className="space-y-4">
      {/* Toast thông báo hành động */}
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

      {/* Thanh tác vụ: Nút Lưu Data & Thêm Nhân Viên Thời Vụ */}
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        {onSaveData && (
          <AutoSaveBadge hasUnsavedChanges={hasUnsavedChanges} cloudSyncStatus={isSavingData ? 'syncing' : undefined} />
        )}

        <button
          type="button"
          onClick={() => {
            setEditingWorker(null);
            setIsFormOpen(true);
          }}
          className="px-4 py-2.5 bg-[#0f3d64] hover:bg-[#154c79] text-white font-black text-xs sm:text-sm rounded-xl shadow-sm flex items-center gap-2 transition cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>+ Thêm Nhân Viên Thời Vụ</span>
        </button>
      </div>

      {/* 5 Thẻ chỉ số tổng quan (Metric Cards) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Tổng nhân công thời vụ</span>
            <HardHat className="w-4 h-4 text-sky-700" />
          </div>
          <div className="text-xl font-black text-slate-800">
            {stats.totalWorkers} <span className="text-xs font-normal text-slate-500">thợ ({stats.activeWorkers} đang làm)</span>
          </div>
          <p className="text-[11px] text-emerald-700 font-semibold mt-1">
            🟢 {stats.recordedWorkersCount} tham gia chấm công &bull; Tổng {stats.totalWorkDays} công
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Tiền công theo ngày</span>
            <DollarSign className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-xl font-black text-slate-800 font-mono">
            {formatNumberOnly(stats.totalSalaryByDays)} <span className="text-xs font-normal text-slate-500">đ</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Tiền OT ({stats.totalOvertimeHours}h): {formatNumberOnly(stats.totalOvertimePay)} đ
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Tổng thu nhập thợ</span>
            <CreditCard className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-xl font-black text-slate-800 font-mono">
            {formatNumberOnly(stats.totalIncome)} <span className="text-xs font-normal text-slate-500">đ</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Bao gồm lương ngày, OT, ăn ca, phụ cấp
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold mb-1">
            <span>Khấu trừ & Tạm ứng</span>
            <ShieldCheck className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-xl font-black text-rose-600 font-mono">
            {formatNumberOnly(stats.totalTax + stats.totalAdvance)} <span className="text-xs font-normal text-slate-500">đ</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            Thuế 10%: {formatNumberOnly(stats.totalTax)} đ | Tạm ứng: {formatNumberOnly(stats.totalAdvance)} đ
          </p>
        </div>

        <div className="bg-white p-3.5 rounded-xl border-2 border-emerald-500/30 bg-emerald-50/20 shadow-2xs col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-emerald-900 text-xs font-bold mb-1">
            <span>Tổng thực chi thanh toán</span>
            <Banknote className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-xl font-black text-emerald-800 font-mono">
            {formatNumberOnly(stats.totalNet)} <span className="text-xs font-normal text-emerald-600">đ</span>
          </div>
          <p className="text-[11px] text-slate-600 mt-1">
            ATM: {formatNumberOnly(stats.totalBankPay)} đ | Mặt: {formatNumberOnly(stats.totalCashPay)} đ
          </p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="no-print bg-white p-3 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
          {/* Input Tìm kiếm */}
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <DebouncedSearchInput
              type="text"
              placeholder="Tìm theo tên thợ, mã, SĐT, CCCD, nghề nghiệp..."
              value={searchTerm}
              onValueChange={setSearchTerm}
              className="w-full pl-9 pr-3 py-1.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-sky-500 text-xs"
            />
          </div>

          {/* Lọc Trạng thái làm việc (Chỉ Đang làm việc mới hiện sang 2.2, 2.3, 2.4) */}
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value as any)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-bold text-slate-800 text-xs"
          >
            <option value="ALL">Trạng thái làm việc (Tất cả: {workers.length})</option>
            <option value="ACTIVE">🟢 Đang làm việc ({stats.activeWorkers})</option>
            <option value="COMPLETED">⚪ Đã nghỉ / Xong việc ({workers.length - stats.activeWorkers})</option>
          </select>

          {/* Lọc Chu kỳ lương */}
          <select
            value={selectedWorkerCycleFilter}
            onChange={(e) => setSelectedWorkerCycleFilter(e.target.value as any)}
            className="px-2.5 py-1.5 border border-sky-300 rounded-lg bg-sky-50/50 font-bold text-[#0f3d64] text-xs"
          >
            <option value="ALL">Chu kỳ lương (Tất cả)</option>
            <option value="1_WEEK">Lương 1 Tuần</option>
            <option value="2_WEEKS">Lương 2 Tuần</option>
            <option value="1_MONTH">Lương Tháng</option>
            <option value="TEAM">Tổ Đội (Không chấm công)</option>
          </select>

          {/* Lọc Dự án */}
          <select
            value={selectedProject}
            onChange={(e) => setSelectedProject(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium text-slate-700 text-xs"
          >
            <option value="ALL">Tất cả công trình ({projects.length})</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          {/* Lọc Nghề nghiệp */}
          <select
            value={selectedTrade}
            onChange={(e) => setSelectedTrade(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium text-slate-700 text-xs"
          >
            <option value="ALL">Tất cả nghề nghiệp</option>
            {trades.map((t) => (
              <option key={t} value={t}>
                {t}
                {isStandardTradeCategory(t) ? '' : ' (chưa phân loại)'}
              </option>
            ))}
          </select>

          {/* Lọc Tổ đội */}
          <select
            value={selectedTeam}
            onChange={(e) => setSelectedTeam(e.target.value)}
            className="px-2.5 py-1.5 border border-purple-300 rounded-lg bg-purple-50/50 font-bold text-purple-900 text-xs"
          >
            <option value="ALL">Tất cả tổ đội ({teamNames.length})</option>
            {teamFilterOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
            <option value="__NONE__">Chưa xếp tổ đội</option>
          </select>
          {onUpdateTeamNames && (
            <button
              type="button"
              onClick={() => setIsTeamManagerOpen(true)}
              className="px-2.5 py-1.5 border border-purple-300 rounded-lg bg-white font-bold text-purple-800 text-xs flex items-center gap-1 cursor-pointer hover:bg-purple-50"
              title="Thêm, đổi tên, xóa Tổ Đội"
            >
              <Users className="w-3.5 h-3.5" /> Quản lý Tổ Đội
            </button>
          )}

          {/* Lọc Hình thức nhận lương */}
          <select
            value={selectedPaymentMethod}
            onChange={(e) => setSelectedPaymentMethod(e.target.value as any)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium text-slate-700 text-xs"
          >
            <option value="ALL">Hình thức nhận lương (Tất cả)</option>
            <option value="BANK">Chuyển khoản ATM</option>
            <option value="CASH">Tiền mặt tại công trường</option>
          </select>

          {/* Lọc Cam kết 08 */}
          <select
            value={selectedTaxFilter}
            onChange={(e) => setSelectedTaxFilter(e.target.value as any)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium text-slate-700 text-xs"
          >
            <option value="ALL">Thuế TNCN (Tất cả)</option>
            <option value="HAS_COMMITMENT">Đã có Cam kết 08 (Miễn thuế)</option>
            <option value="NO_COMMITMENT">Chưa có Cam kết (Khấu trừ 10%)</option>
          </select>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Bộ sắp xếp thứ tự đồng bộ đa máy */}
          <div className="flex items-center gap-1.5 bg-slate-100/90 border border-slate-300 rounded-lg px-2.5 py-1 text-xs">
            <ArrowUpDown className="w-3.5 h-3.5 text-sky-700 shrink-0" />
            <span className="font-semibold text-slate-600 hidden sm:inline">Sắp xếp:</span>
            <select
              value={sortField}
              onChange={(e) => setSortField(e.target.value as any)}
              className="bg-transparent font-medium text-slate-800 focus:outline-none cursor-pointer text-xs"
            >
              <option value="default">Thứ tự STT / Mã thợ (Chuẩn đồng bộ)</option>
              <option value="code">Mã thợ (PNC-TV01, TV02...)</option>
              <option value="name">Họ và tên thợ (A &rarr; Z)</option>
              <option value="dailyRate">Đơn giá ngày</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-white text-sky-800 border border-slate-300 hover:bg-sky-50 cursor-pointer shadow-2xs transition"
              title={sortDirection === 'asc' ? 'Đang sắp xếp Tăng dần (A-Z, 1-9). Bấm để đảo chiều.' : 'Đang sắp xếp Giảm dần (Z-A, 9-1). Bấm để đảo chiều.'}
            >
              {sortDirection === 'asc' ? '▲ Tăng' : '▼ Giảm'}
            </button>
          </div>

          {/* Nút Chuẩn hóa & Khóa STT đồng bộ đa máy */}
          <button
            type="button"
            onClick={() => handleNormalizeOrder('code')}
            className="px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-[#0f3d64] border border-sky-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
            title="Đánh lại số thứ tự STT (1, 2, 3...) theo Mã thợ tăng dần và lưu cố định lên Cloud để tất cả máy tính hiển thị chuẩn xác 100%"
          >
            <ListOrdered className="w-3.5 h-3.5 text-sky-700" />
            <span>Chuẩn hóa STT (1, 2, 3...)</span>
          </button>

          <span className="text-xs text-slate-500 font-semibold ml-auto">
            Hiển thị <strong>{filteredWorkers.length}</strong> / {workers.length} công nhân
          </span>
        </div>
      </div>

      {/* THANH HÀNH ĐỘNG HÀNG LOẠT (BULK ACTION BAR KHI CHỌN >= 1 CÔNG NHÂN) */}
      {selectedWorkerIds.length > 0 && (
        <div className="bg-sky-50 border border-sky-300 rounded-xl p-3 px-4 flex flex-wrap items-center justify-between gap-3 text-xs animate-in fade-in duration-150 shadow-2xs">
          <div className="flex items-center gap-2 text-sky-950 font-bold">
            <CheckSquare className="w-4 h-4 text-sky-700" />
            <span>Đã chọn <strong className="text-sky-800">{selectedWorkerIds.length}</strong> công nhân thời vụ</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintSelectedWorkers}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>In danh sách đã chọn</span>
            </button>

            <button
              type="button"
              onClick={() => setIsBatchDeleting(true)}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Xóa {selectedWorkerIds.length} mục đã chọn</span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedWorkerIds([])}
              className="px-2.5 py-1.5 bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-semibold rounded-lg transition cursor-pointer"
            >
              Bỏ chọn
            </button>
          </div>
        </div>
      )}

      {/* Hướng dẫn đồng bộ trực quan */}
      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-2.5 px-4 flex flex-wrap items-center justify-between text-[11px] text-slate-700">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            <span>
              <strong>Quy tắc đồng bộ:</strong> Chỉ nhân viên có trạng thái <strong className="text-emerald-700">&ldquo;Đang làm việc&rdquo;</strong> mới hiện sang <strong>2.2 Bản Chấm Công</strong>, <strong>2.3 Bản Lương</strong> và <strong>2.4 Bản Ứng Lương</strong>.
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-500"></span>
            <span>
              Khi bật <strong className="text-emerald-700">&ldquo;🟢 Tham gia chấm công&rdquo;</strong> hoặc nhập Số ngày công &gt; 0, lương sẽ <strong>tự động nhảy ngay lập tức</strong>!
            </span>
          </span>
        </div>
      </div>

      {/* Printable Sheet Title (Only visible in Print view) */}
      <div className="hidden print:block mb-4 text-center">
        <h2 className="text-base font-black uppercase text-slate-900">
          {config.name}
        </h2>
        <p className="text-xs text-slate-600">
          Địa chỉ: {config.address} — MST: {config.taxCode}
        </p>
        <h1 className="text-lg font-black uppercase text-slate-900 mt-2">
          BẢNG THANH TOÁN TIỀN CÔNG NHÂN LỰC THỜI VỤ & KÝ NHẬN TẠI CÔNG TRƯỜNG
        </h1>
        <p className="text-xs font-semibold text-slate-700">
          Tháng {currentMonth < 10 ? `0${currentMonth}` : currentMonth}/{currentYear} — Lập ngày: {config.paymentDate}
        </p>
      </div>

      {/* Main Spreadsheet Table - Thuần thông tin khai báo nhân sự thời vụ, không viền textbox nặng nề */}
      <div className="border border-slate-300 rounded-xl overflow-x-auto max-h-[660px] relative text-xs bg-white shadow-2xs">
        <table className="w-full border-collapse text-left whitespace-nowrap">
          <thead className="bg-[#0f3d64] text-white font-bold sticky top-0 z-20 select-none shadow-xs">
            <tr>
              <th className="p-2.5 border-r border-sky-800 text-center w-10">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={handleToggleSelectAll}
                  className="rounded text-sky-600 focus:ring-0 cursor-pointer"
                  title="Chọn tất cả công nhân"
                />
              </th>
              <th
                onClick={() => handleToggleSort('default')}
                className="p-2.5 border-r border-sky-800 text-center w-12 cursor-pointer hover:bg-sky-800/80 transition select-none"
                title="Sắp xếp theo STT cố định"
              >
                <div className="flex items-center justify-center gap-1">
                  <span>STT</span>
                  {sortField === 'default' && (
                    <span className="text-[10px] text-amber-300">{sortDirection === 'asc' ? '▲' : '▼'}</span>
                  )}
                </div>
              </th>
              <th
                onClick={() => handleToggleSort('code')}
                className="p-2.5 border-r border-sky-800 text-center w-24 cursor-pointer hover:bg-sky-800/80 transition select-none"
                title="Sắp xếp theo Mã thợ (PNC-TV01, TV02...)"
              >
                <div className="flex items-center justify-center gap-1">
                  <span>Mã thợ</span>
                  {sortField === 'code' ? (
                    <span className="text-[10px] text-amber-300">{sortDirection === 'asc' ? '▲' : '▼'}</span>
                  ) : (
                    <ArrowUpDown className="w-2.5 h-2.5 opacity-50" />
                  )}
                </div>
              </th>
              <th
                onClick={() => handleToggleSort('name')}
                className="p-2.5 border-r border-sky-800 sticky left-0 bg-[#0f3d64] z-30 min-w-[180px] cursor-pointer hover:bg-sky-800/80 transition select-none"
                title="Sắp xếp theo Họ tên (A-Z)"
              >
                <div className="flex items-center gap-1">
                  <span>Họ và tên công nhân</span>
                  {sortField === 'name' ? (
                    <span className="text-[10px] text-amber-300">{sortDirection === 'asc' ? '▲' : '▼'}</span>
                  ) : (
                    <ArrowUpDown className="w-2.5 h-2.5 opacity-50" />
                  )}
                </div>
              </th>
              <th className="p-2.5 border-r border-sky-800 text-center min-w-[120px]">
                <div>Chu kỳ lương</div>
              </th>
              <th className="p-2.5 border-r border-sky-800 min-w-[140px]">Nghề nghiệp / Bậc thợ</th>
              <th className="p-2.5 border-r border-sky-800 min-w-[130px]">Tên Tổ Đội</th>
              <th className="p-2.5 border-r border-sky-800 min-w-[160px]">Công trình</th>
              <th className="p-2.5 border-r border-sky-800 text-center min-w-[110px]">SĐT / CCCD</th>
              <th
                onClick={() => handleToggleSort('dailyRate')}
                className="p-2.5 border-r border-sky-800 text-right min-w-[115px] bg-[#124977] cursor-pointer hover:bg-[#185e99] transition select-none"
                title="Sắp xếp theo Đơn giá ngày"
              >
                <div className="flex items-center justify-end gap-1">
                  <span>Đơn giá ngày</span>
                  {sortField === 'dailyRate' ? (
                    <span className="text-[10px] text-amber-300">{sortDirection === 'asc' ? '▲' : '▼'}</span>
                  ) : (
                    <ArrowUpDown className="w-2.5 h-2.5 opacity-50" />
                  )}
                </div>
              </th>
              <th className="p-2.5 border-r border-sky-800 min-w-[140px]">Hình thức & STK</th>
              <th className="p-2.5 border-r border-sky-800 text-center min-w-[100px]">Cam kết 08</th>
              <th className="p-2.5 border-r border-sky-800 text-center min-w-[115px]">Trạng thái</th>
              <th className="p-2.5 text-center w-36 no-print sticky right-0 bg-[#0f3d64] z-30">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredWorkers.length === 0 ? (
              <tr>
                <td colSpan={14} className="p-12 text-center text-slate-400">
                  <HardHat className="w-12 h-12 mx-auto text-amber-500/70 mb-3" />
                  <p className="font-bold text-base text-slate-700">
                    {workers.length === 0
                      ? 'Danh sách nhân lực thời vụ đang trống'
                      : 'Không tìm thấy công nhân kỹ thuật thời vụ phù hợp với bộ lọc'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    {workers.length === 0
                      ? 'Bạn có thể bắt đầu thêm mới công nhân công trường của mình, hoặc bấm "Nạp thợ mẫu" để tham khảo 12 công nhân kỹ thuật chuẩn.'
                      : 'Hãy thử xóa bộ lọc tìm kiếm hoặc thêm mới công nhân.'}
                  </p>
                  {workers.length === 0 && (
                    <div className="flex items-center justify-center gap-3 mt-4">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWorker(null);
                          setIsFormOpen(true);
                        }}
                        className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Thêm công nhân đầu tiên</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowResetConfirm(true)}
                        className="px-4 py-2 bg-sky-700 hover:bg-sky-600 text-white font-bold text-xs rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4 text-amber-300" />
                        <span>Nạp lại 12 thợ mẫu</span>
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ) : (
              filteredWorkers.map((w, index) => {
                const isSelected = selectedWorkerIds.includes(w.id);

                return (
                  <tr
                    key={w.id}
                    className={`transition-colors ${
                      w.status !== 'ACTIVE'
                        ? 'bg-slate-100/70 opacity-75'
                        : isSelected
                        ? 'bg-sky-50/90'
                        : index % 2 === 0
                        ? 'bg-white hover:bg-sky-50/40'
                        : 'bg-slate-50/30 hover:bg-sky-50/40'
                    }`}
                  >
                    {/* Checkbox chọn hàng */}
                    <td className="p-2.5 border-r border-slate-200 text-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelectWorker(w.id)}
                        className="rounded text-sky-600 focus:ring-0 cursor-pointer"
                      />
                    </td>

                    {/* STT */}
                    <td className="p-2.5 border-r border-slate-200 text-center text-slate-500 font-mono">
                      {index + 1}
                    </td>

                    {/* Mã thợ */}
                    <td
                      onClick={() => {
                        setEditingWorker(w);
                        setIsFormOpen(true);
                      }}
                      className="p-2.5 border-r border-slate-200 font-mono font-bold text-[#0f3d64] text-center cursor-pointer hover:underline"
                      title="Bấm để chỉnh sửa hồ sơ"
                    >
                      {w.code}
                    </td>

                    {/* Họ và tên công nhân - trình bày chữ đơn giản, gọn nhẹ */}
                    <td className="p-2.5 border-r border-slate-200 sticky left-0 bg-white hover:bg-sky-50/60 font-bold text-slate-900 z-10">
                      <div
                        onClick={() => {
                          setEditingWorker(w);
                          setIsFormOpen(true);
                        }}
                        className="cursor-pointer hover:text-sky-700 hover:underline"
                        title="Bấm để chỉnh sửa thông tin công nhân"
                      >
                        {w.fullName}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 no-print font-normal">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingWorker(w);
                            setIsFormOpen(true);
                          }}
                          className="text-[10px] text-sky-700 hover:underline font-semibold flex items-center gap-0.5 cursor-pointer"
                        >
                          <Edit2 className="w-2.5 h-2.5" /> Sửa
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setWorkerToDelete(w);
                          }}
                          className="text-[10px] text-rose-600 hover:underline font-semibold flex items-center gap-0.5 cursor-pointer"
                        >
                          <Trash2 className="w-2.5 h-2.5" /> Xóa
                        </button>
                      </div>
                    </td>

                    {/* Chu kỳ tính lương */}
                    <td className="p-2.5 border-r border-slate-200 text-center">
                      <select
                        value={w.payrollCycleType || '1_MONTH'}
                        onChange={(e) => {
                          const newCycle = e.target.value as SeasonalCycleType;
                          try {
                            localStorage.setItem('seasonal_payroll_active_tab', newCycle);
                          } catch {}
                          handleQuickUpdate(w, { payrollCycleType: newCycle, cycleUpdatedAt: Date.now() });
                          showToast(
                            `Đã chuyển ${w.fullName} sang ${
                              newCycle === '1_WEEK'
                                ? 'Lương 1 Tuần'
                                : newCycle === '2_WEEKS'
                                ? 'Lương 2 Tuần'
                                : newCycle === 'TEAM'
                                ? 'Tổ Đội'
                                : 'Lương Tháng'
                            }!`
                          );
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer bg-transparent focus:outline-none ${
                          (w.payrollCycleType || '1_MONTH') === '2_WEEKS'
                            ? 'text-amber-800'
                            : (w.payrollCycleType || '1_MONTH') === '1_WEEK'
                            ? 'text-sky-800'
                            : (w.payrollCycleType || '1_MONTH') === 'TEAM'
                            ? 'text-purple-800'
                            : 'text-emerald-800'
                        }`}
                        title="Chọn chu kỳ lương: Lương 1 Tuần, Lương 2 Tuần, Lương Tháng hoặc Tổ Đội"
                      >
                        <option value="1_WEEK">Lương 1 Tuần</option>
                        <option value="2_WEEKS">Lương 2 Tuần</option>
                        <option value="1_MONTH">Lương Tháng</option>
                        <option value="TEAM">Tổ Đội</option>
                      </select>
                    </td>

                    {/* Nghề nghiệp / Bậc thợ: phân loại Thợ Cơ Khí, Phụ Cơ Khí, Thợ Điện, Phụ Điện */}
                    <td className="p-2.5 border-r border-slate-200 text-slate-800" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={w.trade || ''}
                        onChange={(e) => {
                          const nextTrade = e.target.value;
                          if (!nextTrade) return;
                          const nextLevel = skillLevelForTradeCategory(nextTrade);
                          const original = workers.find((x) => x.id === w.id) || w;
                          onUpdateWorker({
                            ...original,
                            trade: nextTrade,
                            ...(nextLevel ? { skillLevel: nextLevel } : {}),
                            updatedAt: Date.now(),
                          });
                          showToast(`Đã xếp ${w.fullName} vào nhóm ${nextTrade} — Nhấn "Lưu Data" để lưu!`);
                        }}
                        className={`w-full px-1 py-0.5 rounded text-[12px] font-semibold cursor-pointer bg-transparent focus:outline-none border ${
                          isStandardTradeCategory(w.trade)
                            ? 'border-transparent hover:border-slate-300 text-slate-900'
                            : 'border-amber-300 bg-amber-50 text-amber-900'
                        }`}
                        title="Chọn phân loại nghề"
                      >
                        {!w.trade && <option value="">— Chọn nghề —</option>}
                        {w.trade && !isStandardTradeCategory(w.trade) && (
                          <option value={w.trade}>{w.trade} (chưa phân loại)</option>
                        )}
                        {SEASONAL_TRADE_CATEGORIES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <div className="text-[10px] text-slate-500 px-1">{w.skillLevel}</div>
                    </td>

                    {/* Tên Tổ Đội */}
                    <td className="p-2.5 border-r border-slate-200 text-slate-800" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={w.teamName || ''}
                        onChange={(e) => {
                          const nextTeam = e.target.value;
                          if (nextTeam === '__MANAGE_TEAMS__') {
                            setIsTeamManagerOpen(true);
                            return;
                          }
                          const original = workers.find((x) => x.id === w.id) || w;
                          onUpdateWorker({ ...original, teamName: nextTeam, updatedAt: Date.now() });
                          showToast(
                            nextTeam
                              ? `Đã xếp ${w.fullName} vào ${nextTeam} — Nhấn "Lưu Data" để lưu!`
                              : `Đã bỏ tổ đội của ${w.fullName} — Nhấn "Lưu Data" để lưu!`
                          );
                        }}
                        className={`w-full px-1 py-0.5 rounded text-[12px] font-bold cursor-pointer bg-transparent focus:outline-none border ${
                          w.teamName ? 'border-transparent hover:border-purple-300 text-purple-900' : 'border-slate-200 text-slate-400'
                        }`}
                        title="Chọn tổ đội"
                      >
                        <option value="">— Chưa xếp —</option>
                        {w.teamName && !teamNames.includes(w.teamName) && (
                          <option value={w.teamName}>{w.teamName}</option>
                        )}
                        {teamNames.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                        {onUpdateTeamNames && <option value="__MANAGE_TEAMS__">+ Thêm / đổi tên tổ đội...</option>}
                      </select>
                    </td>

                    {/* Công trình */}
                    <td className="p-2.5 border-r border-slate-200 text-slate-700">
                      <div className="font-semibold text-[#0f3d64]">{w.project || '—'}</div>
                      {w.teamLeader && <div className="text-[10px] text-slate-500">{w.teamLeader}</div>}
                    </td>

                    {/* SĐT / CCCD */}
                    <td className="p-2.5 border-r border-slate-200 text-center font-mono text-[11px] text-slate-600">
                      <div>{w.phone || '—'}</div>
                      <div className="text-[10px] text-slate-400">{w.idCard || '—'}</div>
                    </td>

                    {/* Đơn giá ngày - Tổ Đội hiển thị "Theo kỳ Tổ Đội" thay vì gán nhầm vào đơn giá ngày công */}
                    <td
                      onClick={() => {
                        const fullWorker =
                          workers.find((x) => x.id === w.id || x.code === w.code) || w;
                        setEditingWorker(fullWorker);
                        setIsFormOpen(true);
                      }}
                      className="p-2.5 border-r border-slate-200 text-right font-mono font-bold text-[#0f3d64] cursor-pointer hover:bg-sky-50"
                      title={
                        (w.payrollCycleType || '1_MONTH') === 'TEAM'
                          ? 'Nhân sự Tổ Đội không áp đơn giá ngày công mà nhận lương linh hoạt theo từng kỳ tại Tab Bản Lương Tổ Đội'
                          : 'Bấm để sửa đơn giá ngày'
                      }
                    >
                      {(w.payrollCycleType || '1_MONTH') === 'TEAM' ? (
                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-800 border border-purple-200 font-sans text-[10px] font-bold">
                          Theo kỳ Tổ Đội
                        </span>
                      ) : (
                        <>
                          {formatNumberOnly(w.dailyRate || 0)}{' '}
                          <span className="text-[10px] font-normal text-slate-500">đ</span>
                        </>
                      )}
                    </td>

                    {/* Hình thức & STK */}
                    <td className="p-2.5 border-r border-slate-200 text-slate-700">
                      {w.paymentMethod === 'BANK' && w.bankAccount ? (
                        <div>
                          <div className="font-bold text-blue-900 font-mono text-[11px]">
                            {w.bankAccount}
                          </div>
                          <div className="text-[10px] text-slate-500">{w.bankName}</div>
                        </div>
                      ) : (
                        <span className="text-slate-600 text-[11px]">
                          {w.bankName || 'Tiền mặt'}
                        </span>
                      )}
                    </td>

                    {/* Cam kết 08 */}
                    <td className="p-2.5 border-r border-slate-200 text-center">
                      <button
                        type="button"
                        onClick={() =>
                          handleQuickUpdate(w, { hasTaxCommitment: !w.hasTaxCommitment })
                        }
                        className="cursor-pointer"
                        title="Bấm để bật/tắt Cam kết 08 (Miễn hoặc Khấu trừ 10%)"
                      >
                        {w.hasTaxCommitment ? (
                          <span className="text-[11px] text-emerald-700 font-bold hover:underline">
                            Có CK 08
                          </span>
                        ) : (
                          <span className="text-[11px] text-amber-800 font-bold hover:underline">
                            Trừ 10%
                          </span>
                        )}
                      </button>
                    </td>

                    {/* Trạng thái làm việc */}
                    <td className="p-2.5 border-r border-slate-200 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleWorkerStatus(w)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                          w.status === 'ACTIVE'
                            ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                        title="Bấm để chuyển đổi Đang làm việc / Đã nghỉ việc"
                      >
                        {w.status === 'ACTIVE' ? '🟢 Đang làm việc' : '⚪ Đã nghỉ việc'}
                      </button>
                    </td>

                    {/* CỘT THAO TÁC */}
                    <td className="p-2 text-center no-print sticky right-0 bg-white hover:bg-sky-50/60 z-20 border-l border-slate-200">
                      <div className="flex items-center justify-center gap-1.5">
                        {(w.payrollCycleType || '1_MONTH') !== 'TEAM' && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedWorkerIdForShare(String(w.id));
                              setIsMobileShareOpen(true);
                            }}
                            className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                            title="Tạo link & mã QR chấm công trên điện thoại cho thợ này"
                          >
                            <Smartphone className="w-3 h-3 text-emerald-700" />
                            <span>Link thợ</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            const fullWorker =
                              workers.find((x) => x.id === w.id || x.code === w.code) || w;
                            setEditingWorker(fullWorker);
                            setIsFormOpen(true);
                          }}
                          className="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 rounded font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                          title="Chỉnh sửa thông tin khai báo công nhân"
                        >
                          <Edit2 className="w-3 h-3 text-sky-700" />
                          <span>Sửa</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setWorkerToDelete(w)}
                          className="px-2 py-1 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-200 rounded font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                          title="Xóa công nhân thời vụ này khỏi hệ thống"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Xóa</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>

          {/* Dòng tổng cộng chân bảng */}
          <tfoot className="bg-slate-100 font-bold text-slate-900 sticky bottom-0 border-t border-slate-300 z-20">
            <tr>
              <td colSpan={9} className="p-2.5 border-r border-slate-300 uppercase text-right tracking-wider font-extrabold text-[#0f3d64]">
                TỔNG CỘNG DANH SÁCH ({filteredWorkers.length} CÔNG NHÂN):
              </td>
              <td className="p-2.5 border-r border-slate-300 text-right font-mono font-bold text-sky-900">
                —
              </td>
              <td colSpan={4} className="p-2.5 text-slate-600 text-[11px] font-semibold">
                🟢 {stats.activeWorkers} đang làm việc &bull; {filteredWorkers.length - stats.activeWorkers} đã nghỉ
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Chữ ký duyệt chi trả (In ấn) */}
      <div className="hidden print:grid grid-cols-4 gap-4 mt-8 pt-4 text-center text-xs">
        <div>
          <p className="font-bold uppercase text-slate-900">NGƯỜI LẬP BIỂU</p>
          <p className="text-[10px] text-slate-500 italic">(Ký, ghi rõ họ tên)</p>
          <div className="h-20"></div>
          <p className="font-semibold text-slate-800">Lê Hồng Nhung</p>
        </div>
        <div>
          <p className="font-bold uppercase text-slate-900">CHỈ HUY TRƯỞNG CÔNG TRÌNH</p>
          <p className="text-[10px] text-slate-500 italic">(Xác nhận ngày công & OT)</p>
          <div className="h-20"></div>
          <p className="font-semibold text-slate-800">KS. Trần Văn Minh</p>
        </div>
        <div>
          <p className="font-bold uppercase text-slate-900">KẾ TOÁN TRƯỞNG</p>
          <p className="text-[10px] text-slate-500 italic">(Kiểm tra đối soát)</p>
          <div className="h-20"></div>
          <p className="font-semibold text-slate-800">Nguyễn Thanh Thúy</p>
        </div>
        <div>
          <p className="font-bold uppercase text-slate-900">GIÁM ĐỐC CÔNG TY</p>
          <p className="text-[10px] text-slate-500 italic">(Duyệt chi trả tiền công)</p>
          <div className="h-20"></div>
          <p className="font-semibold text-slate-800">Admin</p>
        </div>
      </div>

      {/* MODAL: QUẢN LÝ TÊN TỔ ĐỘI */}
      {isTeamManagerOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => {
            setIsTeamManagerOpen(false);
            setRenamingTeam(null);
          }}
        >
          <div
            className="bg-white rounded-xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <div className="font-bold text-[#0f3d64] flex items-center gap-2">
                <Users className="w-4 h-4 text-purple-700" /> Quản lý Tên Tổ Đội
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsTeamManagerOpen(false);
                  setRenamingTeam(null);
                }}
                className="p-1 rounded hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 text-sm">
              {teamNames.length === 0 && (
                <div className="text-slate-400 text-center py-4">Chưa có tổ đội nào. Thêm tổ đội đầu tiên bên dưới.</div>
              )}
              {teamNames.map((t, i) => {
                const memberCount = workers.filter((w) => w.teamName === t).length;
                return (
                  <div key={t} className="flex items-center gap-2 border border-slate-200 rounded-lg px-2.5 py-1.5">
                    {renamingTeam === t ? (
                      <>
                        <input
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleRenameTeam(t, renameDraft);
                              setRenamingTeam(null);
                            } else if (e.key === 'Escape') {
                              setRenamingTeam(null);
                            }
                          }}
                          className="flex-1 min-w-0 px-2 py-1 border border-sky-400 rounded text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            handleRenameTeam(t, renameDraft);
                            setRenamingTeam(null);
                          }}
                          className="px-2 py-1 bg-sky-700 text-white rounded text-xs font-semibold cursor-pointer"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingTeam(null)}
                          className="px-2 py-1 border border-slate-300 rounded text-xs cursor-pointer"
                        >
                          Hủy
                        </button>
                      </>
                    ) : (
                      <>
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{t}</div>
                          <div className="text-[10px] text-slate-500">{memberCount} công nhân</div>
                        </div>
                        <button
                          type="button"
                          title="Lên trên"
                          disabled={i === 0}
                          onClick={() => handleMoveTeam(t, -1)}
                          className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Xuống dưới"
                          disabled={i === teamNames.length - 1}
                          onClick={() => handleMoveTeam(t, 1)}
                          className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingTeam(t);
                            setRenameDraft(t);
                          }}
                          className="px-2 py-1 text-xs text-sky-700 font-semibold hover:underline cursor-pointer flex items-center gap-0.5"
                        >
                          <Edit2 className="w-3 h-3" /> Đổi tên
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveTeam(t)}
                          disabled={memberCount > 0}
                          title={memberCount > 0 ? 'Chuyển hết công nhân sang tổ khác trước khi xóa' : 'Xóa tổ đội'}
                          className="px-2 py-1 text-xs text-rose-600 font-semibold hover:underline disabled:opacity-30 disabled:no-underline cursor-pointer flex items-center gap-0.5"
                        >
                          <Trash2 className="w-3 h-3" /> Xóa
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex gap-2">
              <input
                value={teamDraftName}
                onChange={(e) => setTeamDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && teamDraftName.trim()) {
                    handleAddTeamName(teamDraftName);
                    setTeamDraftName('');
                  }
                }}
                placeholder={`VD: Tổ đội ${teamNames.length + 1}`}
                className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-purple-400"
              />
              <button
                type="button"
                onClick={() => {
                  if (!teamDraftName.trim()) return;
                  handleAddTeamName(teamDraftName);
                  setTeamDraftName('');
                }}
                className="px-3 py-2 bg-purple-700 text-white rounded-lg text-sm font-bold flex items-center gap-1 cursor-pointer hover:bg-purple-800"
              >
                <Plus className="w-4 h-4" /> Thêm
              </button>
            </div>
            <div className="px-4 pb-3 text-[11px] text-slate-500">
              Danh sách dùng chung cho mọi máy sau khi nhấn "Lưu Data". Đổi tên sẽ cập nhật luôn cho các công nhân trong tổ.
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: FORM THÊM / SỬA CÔNG NHÂN THỜI VỤ */}
      <SeasonalWorkerModal
        isOpen={isFormOpen}
        worker={editingWorker}
        config={config}
        projects={availableProjects}
        existingTrades={trades}
        teamNames={teamNames}
        onAddTeamName={onUpdateTeamNames ? handleAddTeamName : undefined}
        initialPeriod={currentPeriodOption}
        onClose={() => {
          setIsFormOpen(false);
          setEditingWorker(null);
        }}
        onSave={(savedWorker) => {
          const isEditing = Boolean(editingWorker);
          if (isEditing) {
            onUpdateWorker(savedWorker);
            showToast(`Đang ghi cập nhật công nhân ${savedWorker.fullName} lên Supabase...`);
          } else {
            onAddWorker(savedWorker);
            showToast(`Đang ghi công nhân mới ${savedWorker.fullName} lên Supabase...`);
          }
          setIsFormOpen(false);
          setEditingWorker(null);
          if (onSaveData) {
            void Promise.resolve(onSaveData())
              .then((ok) => {
                if (ok === false) {
                  showToast(`Lưu trên máy thành công nhưng lỗi ghi Supabase cho ${savedWorker.fullName}. Hãy bấm "Lưu Data"!`);
                } else {
                  showToast(
                    isEditing
                      ? `✓ Đã cập nhật & ghi ${savedWorker.fullName} lên Supabase!`
                      : `✓ Đã thêm mới & ghi ${savedWorker.fullName} lên Supabase!`
                  );
                }
              })
              .catch(() => {});
          }
        }}
        onDelete={(id) => {
          onDeleteWorker(id);
          setIsFormOpen(false);
          setEditingWorker(null);
          showToast('Đang xóa & đồng bộ công nhân thời vụ...');
          if (onSaveData) {
            void Promise.resolve(onSaveData())
              .then((ok) => {
                if (ok === false) {
                  showToast('Lỗi đồng bộ xóa lên Supabase. Hãy bấm "Lưu Data" để thử lại!');
                }
              })
              .catch(() => {});
          }
        }}
        existingCodes={workers.map((w) => w.code)}
      />

      {/* MODAL 2: XEM PHIẾU CÁ NHÂN */}
      <SeasonalWorkerReceiptModal
        isOpen={!!viewingReceiptWorker}
        worker={viewingReceiptWorker}
        config={config}
        periodLabel={currentPeriodOption.label}
        onClose={() => setViewingReceiptWorker(null)}
      />

      {/* MODAL 3: XÁC NHẬN XÓA 1 CÔNG NHÂN (IN-APP DIALOG - KHÔNG BỊ IFRAME CHẶN) */}
      {workerToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-rose-50 border-b border-rose-200 p-4 flex items-center gap-3 text-rose-900">
              <div className="p-2.5 bg-rose-100 rounded-full shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="font-black text-sm uppercase">Xác nhận xóa công nhân thời vụ</h3>
                <p className="text-xs text-rose-700">Hành động này sẽ xóa thợ khỏi danh sách và bảng lương</p>
              </div>
            </div>

            <div className="p-5 text-xs text-slate-700 space-y-3">
              <p>Bạn có chắc chắn muốn xóa công nhân sau khỏi danh sách chi trả?</p>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Họ và tên:</span>
                  <strong className="text-slate-900">{workerToDelete.fullName}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Mã thợ:</span>
                  <strong className="font-mono text-sky-900">{workerToDelete.code}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Nghề nghiệp:</span>
                  <span className="text-slate-800">{workerToDelete.trade} ({workerToDelete.skillLevel})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Công trình:</span>
                  <span className="text-slate-800">{workerToDelete.project}</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200">
                  <span className="text-slate-500 font-bold">Thực lĩnh tuần:</span>
                  <strong className="text-emerald-700 font-mono font-black">{formatNumberOnly(workerToDelete.netSalary)} đ</strong>
                </div>
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setWorkerToDelete(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteWorker(workerToDelete.id);
                  setWorkerToDelete(null);
                  showToast(`Đang xóa & đồng bộ công nhân ${workerToDelete.fullName}...`);
                  if (onSaveData) {
                    void Promise.resolve(onSaveData()).catch(() => {});
                  }
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Đồng ý xóa</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: XÁC NHẬN XÓA HÀNG LOẠT (BATCH DELETE) */}
      {isBatchDeleting && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-rose-50 border-b border-rose-200 p-4 flex items-center gap-3 text-rose-900">
              <div className="p-2.5 bg-rose-100 rounded-full shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="font-black text-sm uppercase">Xóa hàng loạt công nhân đã chọn</h3>
                <p className="text-xs text-rose-700">Đang chọn {selectedWorkerIds.length} công nhân</p>
              </div>
            </div>

            <div className="p-5 text-xs text-slate-700 space-y-3">
              <p>
                Bạn có chắc chắn muốn xóa toàn bộ <strong>{selectedWorkerIds.length}</strong> công nhân đã được tích chọn khỏi danh sách và bảng thanh toán lương?
              </p>
              <p className="text-slate-500 text-[11px] italic">
                Lưu ý: Thao tác này sẽ gỡ bỏ bảng chấm công và tiền lương của các công nhân này.
              </p>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsBatchDeleting(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onDeleteBatchWorkers) {
                    onDeleteBatchWorkers(selectedWorkerIds);
                  } else {
                    selectedWorkerIds.forEach((id) => onDeleteWorker(id));
                  }
                  const count = selectedWorkerIds.length;
                  setSelectedWorkerIds([]);
                  setIsBatchDeleting(false);
                  showToast(`Đang xóa & đồng bộ ${count} công nhân đã chọn...`);
                  // Xóa là xóa thật: ghi ngay lên Supabase như khi xóa từng người (không chờ bấm "Lưu Data")
                  if (onSaveData) {
                    void Promise.resolve(onSaveData()).catch(() => {});
                  }
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa {selectedWorkerIds.length} công nhân</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: XÁC NHẬN KHÔI PHỤC DỮ LIỆU MẪU */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-amber-50 border-b border-amber-200 p-4 flex items-center gap-3 text-amber-900">
              <div className="p-2.5 bg-amber-100 rounded-full shrink-0">
                <RotateCcw className="w-5 h-5 text-amber-700" />
              </div>
              <div>
                <h3 className="font-black text-sm uppercase">Khôi phục danh sách mẫu</h3>
                <p className="text-xs text-amber-700">Tải lại 12 công nhân kỹ thuật chuẩn mẫu ban đầu</p>
              </div>
            </div>

            <div className="p-5 text-xs text-slate-700 space-y-3">
              <p>
                Thao tác này sẽ tải lại danh sách 12 công nhân mẫu đại diện cho các đội thi công: Xây dựng, Cơ điện M&E, Thợ sắt hàn, Sơn nước...
              </p>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetWorkers();
                  setShowResetConfirm(false);
                  showToast('Đã khôi phục danh sách công nhân mẫu ban đầu thành công!');
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Khôi phục dữ liệu mẫu</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: XÁC NHẬN XÓA TOÀN BỘ DANH SÁCH THỢ */}
      {isClearAllConfirming && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-rose-50 border-b border-rose-200 p-4 flex items-center gap-3 text-rose-900">
              <div className="p-2.5 bg-rose-100 rounded-full shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="font-black text-sm uppercase">Xóa toàn bộ danh sách thợ</h3>
                <p className="text-xs text-rose-700">Dọn sạch danh sách để lập danh sách công trình mới</p>
              </div>
            </div>

            <div className="p-5 text-xs text-slate-700 space-y-3">
              <p>
                Bạn có chắc chắn muốn xóa toàn bộ <strong>{workers.length}</strong> công nhân thời vụ trong hệ thống không?
              </p>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs">
                Sau khi xóa trắng, bạn có thể tự do thêm danh sách công nhân thực tế của bạn hoặc bấm <strong>&ldquo;Nạp thợ mẫu&rdquo;</strong> bất kỳ lúc nào nếu muốn xem lại.
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setIsClearAllConfirming(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onClearAllWorkers) {
                    onClearAllWorkers();
                  } else {
                    workers.forEach((w) => onDeleteWorker(w.id));
                  }
                  setSelectedWorkerIds([]);
                  setIsClearAllConfirming(false);
                  showToast('Đang xóa toàn bộ danh sách công nhân thời vụ & đồng bộ...');
                  if (onSaveData) {
                    void Promise.resolve(onSaveData()).catch(() => {});
                  }
                }}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Đồng ý xóa toàn bộ</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 7: TẠO LINK & MÃ QR CHẤM CÔNG DI ĐỘNG TRÊN ĐIỆN THOẠI */}
      <MobileAttendanceShareModal
        isOpen={isMobileShareOpen}
        onClose={() => {
          setIsMobileShareOpen(false);
          setSelectedWorkerIdForShare(null);
        }}
        workers={workers}
        config={config}
        selectedWorkerId={selectedWorkerIdForShare}
        onOpenMobileView={(workerCode) => {
          setIsMobileShareOpen(false);
          if (onOpenMobileView) onOpenMobileView(workerCode);
        }}
        onEnsureSaved={hasUnsavedChanges && onSaveData ? onSaveData : undefined}
      />
    </div>
  );
};
