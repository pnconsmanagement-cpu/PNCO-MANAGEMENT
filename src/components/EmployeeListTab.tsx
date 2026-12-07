import React, { useState, useMemo, useRef, useEffect } from 'react';
import DebouncedSearchInput from './DebouncedSearchInput';
import {
  UserPlus,
  Search,
  Filter,
  CheckSquare,
  Square,
  Edit2,
  Trash2,
  Users,
  Building2,
  CalendarCheck,
  CheckCircle2,
  AlertCircle,
  Download,
  Upload,
  ShieldCheck,
  Mail,
  Phone,
  FileText,
  Clock,
  TrendingUp,
  Sparkles,
  HardHat,
  RotateCcw,
  Sliders,
  Printer,
  Calendar,
  Layers,
  Eraser,
  Save,
  X,
  CreditCard,
  Briefcase,
  DollarSign,
  Plus,
  Minus,
} from 'lucide-react';
import { loadXLSX } from '../utils/lazyLibs';
import { Employee, CompanyConfig, ContractAddendum } from '../types';
import { EmployeeModal } from './EmployeeModal';
import { AnnualSalaryReviewModal } from './AnnualSalaryReviewModal';
import { MonthYearPicker } from './MonthYearPicker';
import { formatNumberOnly, formatVND } from '../utils/numberToVietnameseWords';
import {
  recomputeEmployeePayroll,
  buildMonthlyAttendanceRecord,
  getRealCurrentDateInfo,
} from '../utils/payrollCalculator';
import { getContractStatusInfo } from '../utils/contractHelper';
import { searchIncludes } from '../utils/searchText';

interface EmployeeListTabProps {
  employees: Employee[];
  config: CompanyConfig;
  onChangeMonthYear?: (month: number, year: number) => void;
  onUpdateEmployee: (updated: Employee) => void;
  onAddEmployee: (newEmp: Employee) => void;
  onDeleteEmployee: (id: string) => void;
  onBatchUpdate: (updatedList: Employee[]) => void;
  onGoToAttendance: () => void;
  onGoToSeasonalWorkers?: () => void;
  onResetDefault?: () => void;
  onSaveData?: () => Promise<boolean | void> | boolean | void;
  hasUnsavedChanges?: boolean;
  isSavingData?: boolean;
}

export const EmployeeListTab: React.FC<EmployeeListTabProps> = ({
  employees,
  config,
  onChangeMonthYear,
  onUpdateEmployee,
  onAddEmployee,
  onDeleteEmployee,
  onBatchUpdate,
  onGoToAttendance,
  onGoToSeasonalWorkers,
  onResetDefault,
  onSaveData,
  hasUnsavedChanges = false,
  isSavingData = false,
}) => {
  const realDateInfo = useMemo(() => getRealCurrentDateInfo(), []);
  const activeMonth = config.month || realDateInfo.realMonth;
  const activeYear = config.year || realDateInfo.realYear;
  const activeMonthKey = `${activeYear}-${String(activeMonth).padStart(2, '0')}`;

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'RESIGNED' | 'LEAVE'>('ALL');
  const [attendanceFilter, setAttendanceFilter] = useState<'ALL' | 'SELECTED' | 'UNSELECTED'>('ALL');
  const [contractFilter, setContractFilter] = useState<'ALL' | 'UNLIMITED' | 'FIXED' | 'EXPIRING' | 'PROBATION'>('ALL');

  // Chế độ xem: 'ATTENDANCE' (Chấm công & Lương - tương tự Nhân lực thời vụ) hoặc 'CONTRACT' (Hồ sơ & Hợp đồng)
  const [viewMode, setViewMode] = useState<'ATTENDANCE' | 'CONTRACT'>('ATTENDANCE');
  const [isQuickEditMode, setIsQuickEditMode] = useState(true);

  // Bộ đệm gõ phím trực tiếp trên từng ô để không bị cưỡng chế về 0 khi xóa hoặc gõ dấu chấm thập phân
  const [rowDaysBuffer, setRowDaysBuffer] = useState<Record<string, string>>({});
  const [rowOtBuffer, setRowOtBuffer] = useState<Record<string, string>>({});
  const [rowPaidLeaveBuffer, setRowPaidLeaveBuffer] = useState<Record<string, string>>({});
  const [rowUnpaidLeaveBuffer, setRowUnpaidLeaveBuffer] = useState<Record<string, string>>({});

  const [lastSavedCode, setLastSavedCode] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [employeeToDelete, setEmployeeToDelete] = useState<Employee | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  // Annual Salary Review Modal State
  const [isSalaryReviewOpen, setIsSalaryReviewOpen] = useState(false);
  const [salaryReviewEmployee, setSalaryReviewEmployee] = useState<Employee | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
  };

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 3500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  // Departments
  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department));
    return Array.from(set);
  }, [employees]);

  // Statistics
  const totalCount = employees.length;
  const activeCount = employees.filter((e) => (e.status || 'ACTIVE') === 'ACTIVE').length;
  const resignedCount = employees.filter((e) => e.status === 'RESIGNED').length;
  const selectedAttendanceCount = employees.filter((e) => e.selectedForAttendance !== false && e.status !== 'RESIGNED').length;

  // Thống kê chấm công & tiền lương tháng hiện tại
  const attendanceEmployees = useMemo(() => {
    return employees.filter((e) => e.selectedForAttendance !== false && e.status !== 'RESIGNED');
  }, [employees]);

  const totalWorkDays = useMemo(() => {
    return attendanceEmployees.reduce((sum, e) => sum + (e.actualWorkDays || 0), 0);
  }, [attendanceEmployees]);

  const totalOtHours = useMemo(() => {
    return attendanceEmployees.reduce((sum, e) => sum + (e.overtimeHours || 0), 0);
  }, [attendanceEmployees]);

  const totalNetSalary = useMemo(() => {
    return attendanceEmployees.reduce((sum, e) => sum + (e.netSalary || 0), 0);
  }, [attendanceEmployees]);

  // Thống kê Hợp đồng lao động & Thời hạn
  const contractStats = useMemo(() => {
    let unlimited = 0;
    let fixed = 0;
    let probationOrOther = 0;
    let expiringSoon = 0;
    let expired = 0;

    employees.forEach((emp) => {
      const info = getContractStatusInfo(emp);
      if (info.status === 'UNLIMITED') {
        unlimited++;
      } else if (info.status === 'EXPIRED') {
        expired++;
      } else if (info.status === 'EXPIRING_SOON') {
        expiringSoon++;
      } else {
        fixed++;
      }

      if (
        emp.contractType?.includes('Thử việc') ||
        emp.contractType?.includes('khoán') ||
        emp.contractType?.includes('thời vụ')
      ) {
        probationOrOther++;
      }
    });

    return { unlimited, fixed, probationOrOther, expiringSoon, expired };
  }, [employees]);

  // Filtered List
  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      const matchSearch =
        searchIncludes(emp.fullName, searchTerm) ||
        searchIncludes(emp.code, searchTerm) ||
        searchIncludes(emp.title, searchTerm) ||
        (emp.contractType && searchIncludes(emp.contractType, searchTerm)) ||
        (emp.contractDuration && searchIncludes(emp.contractDuration, searchTerm)) ||
        (emp.contractNumber && searchIncludes(emp.contractNumber, searchTerm)) ||
        (emp.email && searchIncludes(emp.email, searchTerm)) ||
        (emp.phone && emp.phone.includes(searchTerm));

      const matchDept = selectedDept === 'ALL' || emp.department === selectedDept;

      const currentStatus = emp.status || 'ACTIVE';
      const matchStatus = statusFilter === 'ALL' || currentStatus === statusFilter;

      const isSelected = emp.selectedForAttendance !== false;
      const matchAttendance =
        attendanceFilter === 'ALL' ||
        (attendanceFilter === 'SELECTED' && isSelected) ||
        (attendanceFilter === 'UNSELECTED' && !isSelected);

      const contractInfo = getContractStatusInfo(emp);
      let matchContract = true;
      if (contractFilter === 'UNLIMITED') {
        matchContract = contractInfo.status === 'UNLIMITED';
      } else if (contractFilter === 'FIXED') {
        matchContract =
          contractInfo.status === 'VALID' &&
          !emp.contractType?.includes('Thử việc') &&
          !emp.contractType?.includes('khoán');
      } else if (contractFilter === 'EXPIRING') {
        matchContract = contractInfo.status === 'EXPIRING_SOON' || contractInfo.status === 'EXPIRED';
      } else if (contractFilter === 'PROBATION') {
        matchContract =
          (emp.contractType?.includes('Thử việc') ||
            emp.contractType?.includes('khoán') ||
            emp.contractType?.includes('thời vụ')) ??
          false;
      }

      return matchSearch && matchDept && matchStatus && matchAttendance && matchContract;
    }).sort((a, b) => {
      if (typeof a.sortOrder === 'number' && typeof b.sortOrder === 'number' && a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [employees, searchTerm, selectedDept, statusFilter, attendanceFilter, contractFilter]);

  // Đồng bộ thay đổi số công / giờ OT của nhân viên vào cả monthlyAttendance[activeMonthKey] để Bản Chấm Công và Bản Lương khớp 100%
  const buildSyncedEmployeeUpdate = (
    emp: Employee,
    overrides: Partial<Employee>
  ): Employee => {
    const nextWorkDays =
      overrides.actualWorkDays !== undefined ? overrides.actualWorkDays : emp.actualWorkDays || 0;
    const nextOt =
      overrides.overtimeHours !== undefined ? overrides.overtimeHours : emp.overtimeHours || 0;
    const nextPaidLeave =
      overrides.paidLeaveDays !== undefined ? overrides.paidLeaveDays : emp.paidLeaveDays || 0;
    const nextUnpaidLeave =
      overrides.unpaidLeaveDays !== undefined ? overrides.unpaidLeaveDays : emp.unpaidLeaveDays || 0;
    const hasAttendance = nextWorkDays > 0 || nextOt > 0 || nextPaidLeave > 0;
    const nextSelected =
      overrides.selectedForAttendance !== undefined
        ? overrides.selectedForAttendance
        : hasAttendance;

    const updatedMonthRecord = buildMonthlyAttendanceRecord(
      activeMonth,
      activeYear,
      nextWorkDays,
      nextOt,
      nextPaidLeave,
      nextUnpaidLeave,
      true
    );

    return recomputeEmployeePayroll({
      ...emp,
      ...overrides,
      actualWorkDays: nextWorkDays,
      overtimeHours: nextOt,
      paidLeaveDays: nextPaidLeave,
      unpaidLeaveDays: nextUnpaidLeave,
      selectedForAttendance: nextSelected,
      monthlyAttendance: {
        ...(emp.monthlyAttendance || {}),
        [activeMonthKey]: updatedMonthRecord,
      },
    });
  };

  // Cập nhật số ngày công thực tế của nhân viên
  const handleWorkDaysChange = (emp: Employee, newDays: number) => {
    const validDays = Math.max(0, Math.min(31, Number(newDays) || 0));
    const recomputed = buildSyncedEmployeeUpdate(emp, {
      actualWorkDays: validDays,
      selectedForAttendance: validDays > 0 || (emp.overtimeHours || 0) > 0,
    });
    onUpdateEmployee(recomputed);
    setLastSavedCode(emp.code);
    setTimeout(() => setLastSavedCode(null), 1500);
  };

  // Tăng giảm nhanh số ngày công (+/- 0.5 công)
  const handleStepWorkDays = (emp: Employee, delta: number) => {
    const current = emp.actualWorkDays || 0;
    const nextVal = Math.max(0, Math.min(31, Number((current + delta).toFixed(1))));
    setRowDaysBuffer((prev) => {
      const next = { ...prev };
      delete next[emp.id];
      return next;
    });
    handleWorkDaysChange(emp, nextVal);
  };

  // Cập nhật giờ tăng ca OT
  const handleOtChange = (emp: Employee, hours: number) => {
    const validOT = Math.max(0, Math.min(200, Number(hours) || 0));
    const recomputed = buildSyncedEmployeeUpdate(emp, {
      overtimeHours: validOT,
      selectedForAttendance: (emp.actualWorkDays || 0) > 0 || validOT > 0,
    });
    onUpdateEmployee(recomputed);
    setLastSavedCode(emp.code);
    setTimeout(() => setLastSavedCode(null), 1500);
  };

  // Tăng giảm nhanh giờ tăng ca (+/- 1h)
  const handleStepOT = (emp: Employee, delta: number) => {
    const current = emp.overtimeHours || 0;
    const nextVal = Math.max(0, Math.min(200, current + delta));
    setRowOtBuffer((prev) => {
      const next = { ...prev };
      delete next[emp.id];
      return next;
    });
    handleOtChange(emp, nextVal);
  };

  // Cập nhật ngày nghỉ phép có lương
  const handlePaidLeaveChange = (emp: Employee, days: number) => {
    const validDays = Math.max(0, Math.min(31, Number(days) || 0));
    const recomputed = buildSyncedEmployeeUpdate(emp, {
      paidLeaveDays: validDays,
    });
    onUpdateEmployee(recomputed);
  };

  // Cập nhật ngày nghỉ không lương
  const handleUnpaidLeaveChange = (emp: Employee, days: number) => {
    const validDays = Math.max(0, Math.min(31, Number(days) || 0));
    const recomputed = buildSyncedEmployeeUpdate(emp, {
      unpaidLeaveDays: validDays,
    });
    onUpdateEmployee(recomputed);
  };

  // Bật / tắt đưa vào chấm công (Tham gia chấm công <-> Chưa chấm công)
  const handleToggleAttendance = (emp: Employee) => {
    const nextSelected = emp.selectedForAttendance === false ? true : false;
    const std = config.standardWorkDays || 26;
    const nextWorkDays = nextSelected
      ? (emp.actualWorkDays || 0) > 0
        ? emp.actualWorkDays
        : std
      : 0;
    const updated = buildSyncedEmployeeUpdate(emp, {
      selectedForAttendance: nextSelected,
      actualWorkDays: nextWorkDays,
      overtimeHours: nextSelected ? emp.overtimeHours || 0 : 0,
    });
    onUpdateEmployee(updated);
    showToast(
      updated.selectedForAttendance
        ? `Đã bật "Tham gia chấm công" cho ${emp.fullName} — Bản Lương tự động nhảy lương!`
        : `Đã tắt chấm công cho ${emp.fullName}`
    );
  };

  // Chọn tất cả hoặc bỏ chọn tất cả
  const handleSelectAllAttendance = (select: boolean) => {
    const std = config.standardWorkDays || 26;
    const targetIds = new Set(filteredEmployees.map((e) => e.id));
    const updatedList = employees.map((e) => {
      if (targetIds.has(e.id) && e.status !== 'RESIGNED') {
        const nextDays = select ? ((e.actualWorkDays || 0) > 0 ? e.actualWorkDays : std) : 0;
        return buildSyncedEmployeeUpdate(e, {
          selectedForAttendance: select,
          actualWorkDays: nextDays,
          overtimeHours: select ? e.overtimeHours || 0 : 0,
        });
      }
      return e;
    });
    onBatchUpdate(updatedList);
    showToast(
      select
        ? 'Đã bật "Tham gia chấm công" cho toàn bộ nhân sự — Bản Lương đã tự động nhảy lương!'
        : 'Đã bỏ chọn chấm công cho toàn bộ'
    );
  };

  // Tiện ích chấm đủ công chuẩn (26 ngày) cho tất cả nhân sự đang chọn
  const handleBatchFillFullDays = () => {
    const std = config.standardWorkDays || 26;
    const targetIds = new Set(filteredEmployees.map((e) => e.id));
    const updatedList = employees.map((e) => {
      if (targetIds.has(e.id) && e.status !== 'RESIGNED') {
        return buildSyncedEmployeeUpdate(e, {
          actualWorkDays: std,
          unpaidLeaveDays: 0,
          selectedForAttendance: true,
        });
      }
      return e;
    });
    setRowDaysBuffer({});
    onBatchUpdate(updatedList);
    showToast(`Đã chấm đủ ${std} ngày công chuẩn cho toàn bộ nhân viên — Bản Chấm Công & Bản Lương đã đồng bộ!`);
  };

  // Tiện ích xóa trắng ngày công để nhập mới từ đầu (0 công)
  const handleBatchClearDays = () => {
    const targetIds = new Set(filteredEmployees.map((e) => e.id));
    const updatedList = employees.map((e) => {
      if (targetIds.has(e.id)) {
        return buildSyncedEmployeeUpdate(e, {
          actualWorkDays: 0,
          overtimeHours: 0,
          paidLeaveDays: 0,
          unpaidLeaveDays: 0,
          selectedForAttendance: false,
        });
      }
      return e;
    });
    setRowDaysBuffer({});
    setRowOtBuffer({});
    onBatchUpdate(updatedList);
    showToast('Đã đặt lại 0 công và 0 OT để nhập mới từ đầu!');
  };

  // Lưu và đồng bộ dữ liệu
  const handleSaveAllAttendance = () => {
    onBatchUpdate(employees);
    showToast('Đã lưu dữ liệu chấm công & tính toán lại bảng lương thành công!');
  };

  // Toggle status (Active <-> Resigned)
  const handleToggleStatus = (emp: Employee) => {
    const newStatus = (emp.status || 'ACTIVE') === 'ACTIVE' ? 'RESIGNED' : 'ACTIVE';
    const updated: Employee = {
      ...emp,
      status: newStatus,
      selectedForAttendance: newStatus === 'ACTIVE',
    };
    onUpdateEmployee(updated);
    showToast(newStatus === 'ACTIVE' ? `Đã mở lại trạng thái làm việc cho ${emp.fullName}` : `Đã chuyển ${emp.fullName} sang Đã nghỉ việc`);
  };

  // Xuất file Excel bảng lương & chấm công chi tiết
  const handleExportExcel = async () => {
    const XLSX = await loadXLSX();
    const mStr = (config.month || 9) < 10 ? `0${config.month || 9}` : `${config.month || 9}`;
    const dataToExport = filteredEmployees.map((e, index) => ({
      STT: index + 1,
      'Mã NV': e.code,
      'Họ và tên': e.fullName,
      'Chức danh': e.title,
      'Bộ phận': e.department,
      'Hình thức lương': e.salaryType === 'DAILY' ? 'Theo ngày' : 'Theo tháng',
      'Hợp đồng lao động': e.contractType || 'HĐLĐ Không xác định thời hạn',
      'Số HĐLĐ': e.contractNumber || '',
      'Thời hạn': e.contractDuration || 'Vô thời hạn',
      'Chấm công': e.selectedForAttendance !== false ? 'Có' : 'Không',
      'Công chuẩn (ngày)': e.standardWorkDays || config.standardWorkDays || 26,
      'Công thực tế (ngày)': e.actualWorkDays || 0,
      'Lương cơ bản (đ)': e.baseSalary,
      'Lương theo công (đ)': e.salaryByActualDays || 0,
      'Giờ OT (h)': e.overtimeHours || 0,
      'Tiền OT (đ)': e.overtimePay || 0,
      'PC Trách nhiệm (đ)': e.responsibilityAllowance || 0,
      'PC Dự án (đ)': e.projectAllowance || 0,
      'Ăn ca (đ)': e.mealAllowance || 0,
      'Xăng xe / ĐT (đ)': e.phoneTravelAllowance || 0,
      'Tổng thu nhập (đ)': e.totalIncome || 0,
      'Đóng BHXH 10.5% (đ)': e.totalInsurance || Math.round((e.insuranceSalary || 0) * 0.105),
      'Giảm trừ NPT': e.dependents || 0,
      'Thuế TNCN (đ)': e.taxPersonalIncome || 0,
      'Tạm ứng (đ)': e.advancePayment || 0,
      'THỰC LĨNH (đ)': e.netSalary || 0,
      'Số tài khoản': e.bankAccount || '',
      'Ngân hàng': e.bankName || '',
      'Trạng thái': (e.status || 'ACTIVE') === 'ACTIVE' ? 'Đang làm việc' : 'Nghỉ việc',
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BangLuongThuongTruc');
    XLSX.writeFile(wb, `Bang_Luong_Cham_Cong_Thuong_Truc_Thang_${mStr}_${config.year || 2026}.xlsx`);
    showToast('Đã xuất file Excel bảng lương & chấm công thành công!');
  };

  // In bảng danh sách thanh toán lương nhân viên thường trực
  const handlePrintPayrollSheet = () => {
    const mStr = (config.month || 9) < 10 ? `0${config.month || 9}` : `${config.month || 9}`;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('Trình duyệt đang chặn cửa sổ pop-up. Vui lòng cho phép pop-up để in bảng lương!');
      return;
    }

    const rowsHtml = filteredEmployees
      .filter((e) => e.selectedForAttendance !== false && e.status !== 'RESIGNED')
      .map(
        (e, idx) => `
        <tr style="border-bottom: 1px solid #ddd;">
          <td style="padding: 6px; text-align: center;">${idx + 1}</td>
          <td style="padding: 6px; font-weight: bold; text-align: center;">${e.code}</td>
          <td style="padding: 6px; font-weight: bold;">${e.fullName}</td>
          <td style="padding: 6px;">${e.department}</td>
          <td style="padding: 6px; text-align: right;">${formatNumberOnly(e.baseSalary)} đ</td>
          <td style="padding: 6px; text-align: center; font-weight: bold;">${e.actualWorkDays || 0}</td>
          <td style="padding: 6px; text-align: right;">${formatNumberOnly(e.salaryByActualDays || 0)} đ</td>
          <td style="padding: 6px; text-align: center;">${e.overtimeHours || 0}h</td>
          <td style="padding: 6px; text-align: right;">${formatNumberOnly(e.overtimePay || 0)} đ</td>
          <td style="padding: 6px; text-align: right;">${formatNumberOnly((e.responsibilityAllowance || 0) + (e.projectAllowance || 0))} đ</td>
          <td style="padding: 6px; text-align: right; color: #b91c1c;">-${formatNumberOnly(e.totalInsurance || 0)} đ</td>
          <td style="padding: 6px; text-align: right; font-weight: bold; color: #0f3d64;">${formatNumberOnly(e.netSalary || 0)} đ</td>
          <td style="padding: 6px; font-family: monospace; font-size: 11px;">${e.bankAccount || 'Tiền mặt'} - ${e.bankName || ''}</td>
          <td style="padding: 6px; text-align: center; width: 90px;"></td>
        </tr>
      `
      )
      .join('');

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Bảng Kê Chi Trả Lương Nhân Viên Thường Trực Tháng ${mStr}/${config.year || 2026}</title>
          <style>
            body { font-family: 'Times New Roman', serif; font-size: 12px; margin: 20px; color: #111; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; }
            th { background-color: #f1f5f9; border: 1px solid #cbd5e1; padding: 6px; text-align: center; }
            td { border: 1px solid #cbd5e1; font-size: 11.5px; }
            .header { text-align: center; margin-bottom: 20px; }
            .signatures { display: flex; justify-content: space-between; margin-top: 40px; text-align: center; }
            @media print {
              body { margin: 10mm; }
              button { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <h3 style="margin: 0; text-transform: uppercase;">${config.companyName || 'CÔNG TY CỔ PHẦN ĐẦU TƯ XÂY DỰNG PHÚC NGUYỄN'}</h3>
            <p style="margin: 3px 0; font-size: 11px;">Địa chỉ: ${config.address || 'TP. Hồ Chí Minh'}</p>
            <h2 style="margin: 15px 0 5px 0; text-transform: uppercase; color: #0f3d64;">BẢNG KÊ CHI TRẢ LƯƠNG NHÂN VIÊN THƯỜNG TRỰC</h2>
            <p style="margin: 0; font-style: italic;">Kỳ lương tháng ${mStr} năm ${config.year || 2026} (Ngày thanh toán: ${config.paymentDate || '05/' + mStr + '/' + (config.year || 2026)})</p>
          </div>
          <table>
            <thead>
              <tr>
                <th>STT</th>
                <th>Mã NV</th>
                <th>Họ và tên</th>
                <th>Bộ phận</th>
                <th>Lương cơ bản</th>
                <th>Công thực tế</th>
                <th>Lương theo công</th>
                <th>Giờ OT</th>
                <th>Tiền OT</th>
                <th>Phụ cấp</th>
                <th>Trừ BHXH</th>
                <th>THỰC LĨNH</th>
                <th>Tài khoản ATM</th>
                <th>Ký nhận</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
          <div class="signatures">
            <div>
              <p><strong>NGƯỜI LẬP BIỂU</strong></p>
              <br><br><br>
              <p>Phan Thị Thanh Nga</p>
            </div>
            <div>
              <p><strong>KẾ TOÁN TRƯỞNG</strong></p>
              <br><br><br>
              <p>Nguyễn Thị Thu Hà</p>
            </div>
            <div>
              <p><strong>TỔNG GIÁM ĐỐC</strong></p>
              <br><br><br>
              <p>${config.representative || 'Phan Thanh Hải'}</p>
            </div>
          </div>
          <script>
            window.onload = function() { window.print(); }
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  // Export List CSV
  const handleExportCSV = () => {
    const headers = [
      'STT',
      'Mã NV',
      'Họ và tên',
      'Chức danh',
      'Bộ phận',
      'Hợp đồng lao động',
      'Số HĐLĐ',
      'Thời hạn hợp đồng',
      'Ngày hết hạn HĐ',
      'Ngày vào làm',
      'Trạng thái',
      'Chấm công kỳ này',
      'Lương cơ bản',
      'Công thực tế',
      'Lương theo công',
      'Giờ OT',
      'Tiền OT',
      'PC Trách nhiệm',
      'PC Dự án',
      'Ăn ca',
      'Xăng xe/ĐT',
      'NPT',
      'Lương đóng BH',
      'Phí đóng BHXH (10.5%)',
      'Thực lĩnh',
      'Số tài khoản',
      'Ngân hàng',
    ];

    const rows = filteredEmployees.map((e, idx) => [
      idx + 1,
      `"${e.code}"`,
      `"${e.fullName}"`,
      `"${e.title}"`,
      `"${e.department}"`,
      `"${e.contractType || 'HĐLĐ Không xác định thời hạn'}"`,
      `"${e.contractNumber || ''}"`,
      `"${e.contractDuration || 'Vô thời hạn'}"`,
      `"${e.contractEndDate || ''}"`,
      `"${e.joinDate}"`,
      `"${(e.status || 'ACTIVE') === 'ACTIVE' ? 'Đang làm việc' : e.status === 'RESIGNED' ? 'Nghỉ việc' : 'Tạm hoãn'}"`,
      `"${e.selectedForAttendance !== false ? 'Có' : 'Không'}"`,
      e.baseSalary,
      e.actualWorkDays || 0,
      e.salaryByActualDays || 0,
      e.overtimeHours || 0,
      e.overtimePay || 0,
      e.responsibilityAllowance || 0,
      e.projectAllowance || 0,
      e.mealAllowance,
      e.phoneTravelAllowance,
      e.dependents,
      e.insuranceSalary || 0,
      e.totalInsurance || Math.round((e.insuranceSalary || 0) * 0.105),
      e.netSalary || 0,
      `"${e.bankAccount}"`,
      `"${e.bankName}"`,
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Danh_sach_nhan_su_thuong_truc_${config.periodCode.replace('/', '_')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Sao lưu toàn bộ danh sách nhân viên ra file JSON
  const handleExportJSON = () => {
    const dataStr = JSON.stringify(employees, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Sao_luu_nhan_su_PhucNguyen_${config.periodCode.replace('/', '_')}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Khôi phục từ file JSON sao lưu
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        if (Array.isArray(parsed) && parsed.length > 0) {
          onBatchUpdate(parsed);
          showToast(`Đã khôi phục thành công toàn bộ ${parsed.length} nhân sự từ file sao lưu!`);
        } else {
          alert('File không hợp lệ: Không tìm thấy danh sách nhân sự.');
        }
      } catch (err) {
        alert('Lỗi: Không thể đọc file JSON sao lưu này!');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Áp dụng Tăng Lương Hàng Năm & Phụ Lục HĐLĐ & Cập nhật File Hợp Đồng
  const handleApplySalaryIncrease = (
    employeeId: string,
    updates: {
      newBaseSalary: number;
      addendum: ContractAddendum;
      newContractFileUrl?: string;
      newContractFileName?: string;
      updatedEmail?: string;
    }
  ) => {
    const target = employees.find((e) => e.id === employeeId);
    if (!target) return;

    const existingAddendums = target.contractAddendums || [];
    const updatedEmp: Employee = {
      ...target,
      baseSalary: updates.newBaseSalary,
      contractAddendums: [updates.addendum, ...existingAddendums],
      contractFileUrl: updates.newContractFileUrl || target.contractFileUrl,
      contractFileName: updates.newContractFileName || target.contractFileName,
      email: updates.updatedEmail || target.email,
    };

    onUpdateEmployee(updatedEmp);
    if (onSaveData) {
      void Promise.resolve(onSaveData()).catch(() => {});
    }
    showToast(`Đã áp dụng mức lương mới và ban hành Phụ lục HĐ cho ${target.fullName}!`);
  };

  const monthFormatted = (config.month || 9) < 10 ? `0${config.month || 9}` : config.month;
  const yearFormatted = config.year || 2026;

  return (
    <div className="flex flex-col gap-4 text-xs">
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

      {/* ========================================================================= */}
      {/* 1. TOP BANNER GIỐNG NHÂN LỰC THỜI VỤ: Thiết kế màu xanh `#0f3d64` đẳng cấp */}
      {/* ========================================================================= */}
      <div className="bg-gradient-to-r from-[#0f3d64] via-[#154c79] to-[#0f3d64] text-white p-4 sm:p-5 rounded-2xl shadow-md flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-3 bg-sky-400/20 border border-sky-400/40 rounded-xl shrink-0">
            <Users className="w-7 h-7 text-sky-300" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-black tracking-wide uppercase">
                1. DANH SÁCH NHÂN VIÊN THƯỜNG TRỰC CHÍNH THỨC
              </h2>
              <span className="px-2.5 py-0.5 bg-sky-400 text-slate-950 font-black rounded text-[10px] uppercase tracking-wider shadow-xs">
                Hồ sơ nhân sự &bull; Hợp đồng lao động &bull; Khai báo định mức
              </span>
            </div>
            <p className="text-xs text-sky-100 mt-1 max-w-3xl leading-relaxed">
              Quản lý thông tin khai báo hồ sơ nhân viên chính thức, chức danh, mức lương cơ bản, phụ cấp cố định, hợp đồng lao động và tài khoản ngân hàng. (Chấm công tại mục 1.2 Bản Chấm Công, tính lương tại mục 1.3 Bản Lương).
            </p>
          </div>
        </div>

        {/* Thanh tác vụ chính */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Nút LƯU DATA thủ công */}
          {onSaveData && (
            <button
              type="button"
              onClick={async () => {
                const ok = await onSaveData();
                if (ok !== false) {
                  showToast('Đã lưu Data danh sách nhân viên chính thức thành công!');
                }
              }}
              disabled={isSavingData}
              className={`px-3.5 py-2 font-black text-xs rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${
                hasUnsavedChanges
                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 ring-2 ring-white/50'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
              }`}
              title="Nhấn nút Lưu Data để lưu lại toàn bộ dữ liệu nhân viên vừa nhập"
            >
              <Save className={`w-4 h-4 stroke-[2.5] ${isSavingData ? 'animate-bounce' : ''}`} />
              <span>
                {isSavingData
                  ? 'Đang lưu Data...'
                  : hasUnsavedChanges
                  ? 'Lưu Data (Chưa lưu)'
                  : 'Lưu Data'}
              </span>
            </button>
          )}

          {/* Nút Thêm nhân viên */}
          <button
            id="btn-add-permanent-employee"
            type="button"
            onClick={() => {
              setEditingEmployee(null);
              setIsModalOpen(true);
            }}
            className="px-3.5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-slate-950 stroke-[2.5]" />
            <span>+ Thêm nhân viên mới</span>
          </button>

          {/* Xuất file Excel */}
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-lg shadow-sm flex items-center gap-1.5 transition cursor-pointer"
            title="Xuất file Excel danh sách hồ sơ nhân sự"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Excel</span>
          </button>

          {/* Nút Quy trình Tăng lương hàng năm */}
          <button
            id="btn-annual-salary-review"
            type="button"
            onClick={() => {
              const firstTarget = filteredEmployees.find((e) => e.status !== 'RESIGNED') || employees[0];
              if (firstTarget) {
                setSalaryReviewEmployee(firstTarget);
                setIsSalaryReviewOpen(true);
              }
            }}
            className="px-3 py-2 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white rounded-lg font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs whitespace-nowrap"
            title="Thực hiện quy trình tăng lương hàng năm, ban hành Phụ lục HĐLĐ và gửi Email cho nhân viên"
          >
            <TrendingUp className="w-4 h-4 text-amber-200" />
            <span>Tăng lương & Phụ lục HĐ</span>
          </button>

          {/* Nút Chuyển nhanh sang Nhân lực thời vụ */}
          {onGoToSeasonalWorkers && (
            <button
              id="btn-goto-seasonal-workers"
              type="button"
              onClick={onGoToSeasonalWorkers}
              className="px-3.5 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 rounded-lg font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs whitespace-nowrap"
              title="Chuyển sang Tab 2. Quản lý Công nhân kỹ thuật & Nhân lực thời vụ công trình"
            >
              <HardHat className="w-4 h-4 text-amber-300" />
              <span>Chuyển sang 2. Nhân Lực Thời Vụ →</span>
            </button>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 2. THẺ CHỈ SỐ THỐNG KÊ TỔNG QUAN HỒ SƠ NHÂN SỰ (4 METRIC CARDS) */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between shadow-xs">
          <div>
            <div className="text-slate-500 font-medium">Tổng số nhân sự chính thức</div>
            <div className="text-xl font-black text-slate-900 mt-0.5">{totalCount} người</div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {departments.length} phòng ban chuyên môn
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-[#0f3d64] shrink-0">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between shadow-xs">
          <div>
            <div className="text-slate-500 font-medium">Trạng thái làm việc</div>
            <div className="text-xl font-black text-emerald-700 mt-0.5">
              {activeCount} / {totalCount} người
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              🟢 {activeCount} đang làm &bull; 🔴 {resignedCount} đã nghỉ
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
            <CalendarCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between shadow-xs">
          <div>
            <div className="text-slate-500 font-medium">Hợp đồng lao động</div>
            <div className="text-xl font-black text-sky-950 mt-0.5">
              {contractStats.unlimited} vô thời hạn
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {contractStats.fixed} có thời hạn &bull; {contractStats.probationOrOther} thử việc
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
            <FileText className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center justify-between shadow-xs">
          <div>
            <div className="text-slate-500 font-medium">Tổng mức lương cơ bản khai báo</div>
            <div className="text-xl font-black text-[#0f3d64] mt-0.5">
              {formatVND(
                employees
                  .filter((e) => (e.status || 'ACTIVE') === 'ACTIVE')
                  .reduce((s, e) => s + (e.baseSalary || 0), 0)
              )}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Định mức lương hợp đồng đang làm việc
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-800 shrink-0">
            <DollarSign className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 3. THANH TÌM KIẾM, BỘ LỌC HỒ SƠ & SAO LƯU DỮ LIỆU */}
      {/* ========================================================================= */}
      <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {/* Ô Tìm kiếm */}
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <DebouncedSearchInput
                type="text"
                placeholder="Tìm họ tên, mã NV, chức danh, số HĐ, SĐT..."
                value={searchTerm}
                onValueChange={setSearchTerm}
                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded-lg focus:outline-sky-600 bg-slate-50 focus:bg-white text-xs"
              />
            </div>

            {/* Lọc Bộ phận */}
            <select
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white focus:outline-sky-600 text-xs"
            >
              <option value="ALL">Tất cả phòng ban ({departments.length})</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            {/* Lọc Trạng thái nhân sự */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white focus:outline-sky-600 font-medium text-xs"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="ACTIVE">🟢 Đang làm việc ({activeCount})</option>
              <option value="RESIGNED">🔴 Đã nghỉ việc ({resignedCount})</option>
            </select>

            {/* Lọc Hợp đồng lao động */}
            <select
              value={contractFilter}
              onChange={(e) => setContractFilter(e.target.value as any)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white focus:outline-sky-600 font-medium text-slate-800 text-xs"
            >
              <option value="ALL">Tất cả Hợp đồng ({totalCount})</option>
              <option value="UNLIMITED">HĐLĐ Vô thời hạn ({contractStats.unlimited})</option>
              <option value="FIXED">HĐLĐ Có thời hạn ({contractStats.fixed})</option>
              <option value="PROBATION">Thử việc / Khoán việc ({contractStats.probationOrOther})</option>
              {(contractStats.expiringSoon > 0 || contractStats.expired > 0) && (
                <option value="EXPIRING">⚠️ Cần lưu ý hạn HĐ ({contractStats.expiringSoon + contractStats.expired})</option>
              )}
            </select>
          </div>

          {/* Nút Xuất CSV & Sao lưu */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCSV}
              className="px-2.5 py-1.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg font-medium flex items-center gap-1 cursor-pointer transition text-xs"
              title="Xuất danh sách nhân sự ra file CSV"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>Xuất CSV</span>
            </button>

            {/* Sao lưu dữ liệu an toàn ra file JSON */}
            <button
              id="btn-export-json-backup"
              type="button"
              onClick={handleExportJSON}
              className="px-2.5 py-1.5 border border-sky-300 text-sky-800 bg-sky-50/60 hover:bg-sky-100 rounded-lg font-medium flex items-center gap-1 cursor-pointer transition text-xs"
              title="Tải file sao lưu toàn bộ thông tin nhân sự (.json) về máy tính để lưu trữ dự phòng"
            >
              <Download className="w-3.5 h-3.5 text-sky-700" />
              <span>Sao lưu (JSON)</span>
            </button>

            {/* Khôi phục từ file sao lưu */}
            <button
              id="btn-import-json-backup"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg font-medium flex items-center gap-1 cursor-pointer transition text-xs"
              title="Khôi phục danh sách nhân sự từ file sao lưu .json"
            >
              <Upload className="w-3.5 h-3.5 text-slate-600" />
              <span>Khôi phục file</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              onChange={handleImportJSON}
              className="hidden"
            />
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* 4. BẢNG DANH SÁCH THÔNG TIN HỒ SƠ NHÂN VIÊN CHÍNH THỨC (GỌN NHẸ, RÕ RÀNG) */}
      {/* ========================================================================= */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto max-h-[660px]">
          <table className="w-full text-left text-xs border-collapse whitespace-nowrap">
            <thead className="sticky top-0 bg-[#0f3d64] text-white z-20 select-none text-[11px]">
              <tr>
                <th className="p-2.5 border-r border-sky-800 text-center w-12 font-bold">STT</th>
                <th className="p-2.5 border-r border-sky-800 w-20 font-bold text-center">Mã NV</th>
                <th className="p-2.5 border-r border-sky-800 sticky left-0 bg-[#0f3d64] z-30 min-w-[180px] font-bold">
                  Họ và tên
                </th>
                <th className="p-2.5 border-r border-sky-800 min-w-[140px] font-bold">Bộ phận & Chức danh</th>
                <th className="p-2.5 border-r border-sky-800 text-center w-24 font-bold">Hình thức</th>
                <th className="p-2.5 border-r border-sky-800 text-right w-32 font-bold">
                  <div>Mức lương cơ bản</div>
                  <div className="text-[9px] text-amber-200 font-normal">Theo Tháng / Ngày</div>
                </th>
                <th className="p-2.5 border-r border-sky-800 text-right w-32 font-bold">
                  <div>Lương đóng BH</div>
                  <div className="text-[9px] text-amber-200 font-normal">Căn cứ trích BHXH</div>
                </th>
                <th className="p-2.5 border-r border-sky-800 text-right w-32 font-bold">
                  <div>Phụ cấp cố định</div>
                  <div className="text-[9px] text-amber-200 font-normal">Trách nhiệm + Dự án</div>
                </th>
                <th className="p-2.5 border-r border-sky-800 min-w-[165px] font-bold">
                  <div className="flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-amber-300" />
                    <span>Hợp đồng lao động</span>
                  </div>
                </th>
                <th className="p-2.5 border-r border-sky-800 min-w-[135px] font-bold">Thời hạn HĐ</th>
                <th className="p-2.5 border-r border-sky-800 min-w-[165px] font-bold">Liên hệ (SĐT / Email)</th>
                <th className="p-2.5 border-r border-sky-800 min-w-[160px] font-bold">Tài khoản nhận lương</th>
                <th className="p-2.5 border-r border-sky-800 text-center w-24 font-bold">Trạng thái</th>
                <th className="p-2.5 text-center min-w-[125px] font-bold sticky right-0 bg-[#0f3d64] z-30">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={14} className="p-8 text-center text-slate-500 italic">
                    Không tìm thấy nhân viên nào phù hợp với bộ lọc tìm kiếm.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp, idx) => {
                  const isResigned = emp.status === 'RESIGNED';
                  const contractInfo = getContractStatusInfo(emp);
                  const isRecentlySaved = lastSavedCode === emp.code;
                  const totalFixedAllowance =
                    (emp.responsibilityAllowance || 0) +
                    (emp.projectAllowance || 0) +
                    (emp.mealAllowance || 0) +
                    (emp.phoneTravelAllowance || 0);

                  return (
                    <tr
                      key={emp.id}
                      className={`hover:bg-sky-50/50 transition-colors ${
                        isResigned
                          ? 'bg-rose-50/40 text-slate-500'
                          : idx % 2 === 0
                          ? 'bg-white'
                          : 'bg-slate-50/40'
                      }`}
                    >
                      {/* STT */}
                      <td className="p-2.5 border-r border-slate-200 text-center font-mono text-slate-500">
                        {idx + 1}
                      </td>

                      {/* Mã NV */}
                      <td className="p-2.5 border-r border-slate-200 font-mono font-bold text-center text-[#0f3d64]">
                        {emp.code}
                      </td>

                      {/* Họ và tên (Cố định cột trái khi scroll) */}
                      <td className="p-2.5 border-r border-slate-200 sticky left-0 bg-white hover:bg-sky-50 z-10">
                        <div className="flex items-center justify-between gap-2">
                          <div
                            className="font-bold text-slate-900 hover:text-sky-700 cursor-pointer"
                            onClick={() => {
                              setEditingEmployee(emp);
                              setIsModalOpen(true);
                            }}
                            title="Bấm để xem/sửa chi tiết hồ sơ nhân viên"
                          >
                            {emp.fullName}
                          </div>
                          {isRecentlySaved && (
                            <span className="text-[10px] text-emerald-700 bg-emerald-100 px-1 py-0.2 rounded font-bold animate-in fade-in">
                              ✓ Đã lưu
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-[10px] text-slate-500 italic">Vào làm: {emp.joinDate}</span>
                          <div className="flex items-center gap-1.5 no-print">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingEmployee(emp);
                                setIsModalOpen(true);
                              }}
                              className="text-[10px] text-sky-700 hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                              title="Chỉnh sửa hồ sơ nhân viên"
                            >
                              <Edit2 className="w-2.5 h-2.5" />
                              <span>Sửa</span>
                            </button>
                            <span className="text-slate-300">|</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEmployeeToDelete(emp);
                              }}
                              className="text-[10px] text-rose-600 hover:underline font-bold flex items-center gap-0.5 cursor-pointer"
                              title="Xóa nhân viên này khỏi danh sách"
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                              <span>Xóa</span>
                            </button>
                          </div>
                        </div>
                      </td>

                      {/* Bộ phận & Chức danh */}
                      <td className="p-2.5 border-r border-slate-200 text-slate-700">
                        <div className="font-semibold text-slate-900">{emp.department}</div>
                        <div className="text-[10px] text-slate-500">{emp.title}</div>
                      </td>

                      {/* Hình thức trả lương */}
                      <td className="p-2.5 border-r border-slate-200 text-center">
                        {emp.salaryType === 'DAILY' ? (
                          <span className="text-[10px] px-2 py-0.5 rounded font-bold bg-amber-100 text-amber-900 border border-amber-300">
                            Theo ngày
                          </span>
                        ) : (
                          <span className="text-[10px] px-2 py-0.5 rounded font-medium bg-sky-50 text-[#0f3d64] border border-sky-200">
                            Theo tháng
                          </span>
                        )}
                      </td>

                      {/* Mức lương cơ bản */}
                      <td
                        onClick={() => {
                          setEditingEmployee(emp);
                          setIsModalOpen(true);
                        }}
                        title="Bấm để chỉnh sửa mức lương cơ bản"
                        className="p-2.5 border-r border-slate-200 text-right font-mono font-bold text-slate-900 hover:bg-sky-50 cursor-pointer"
                      >
                        {new Intl.NumberFormat('vi-VN').format(emp.baseSalary || 0)} đ
                      </td>

                      {/* Lương đóng BH */}
                      <td
                        onClick={() => {
                          setEditingEmployee(emp);
                          setIsModalOpen(true);
                        }}
                        title="Bấm để chỉnh sửa mức lương đóng bảo hiểm"
                        className="p-2.5 border-r border-slate-200 text-right font-mono font-semibold text-sky-900 hover:bg-sky-50 cursor-pointer"
                      >
                        {(emp.insuranceSalary || 0) > 0 ? (
                          `${new Intl.NumberFormat('vi-VN').format(emp.insuranceSalary || 0)} đ`
                        ) : (
                          <span className="text-slate-400 font-normal">—</span>
                        )}
                      </td>

                      {/* Phụ cấp cố định (Trách nhiệm + Dự án + Khác) */}
                      <td
                        onClick={() => {
                          setEditingEmployee(emp);
                          setIsModalOpen(true);
                        }}
                        title="Bấm để điều chỉnh phụ cấp cho nhân viên"
                        className="p-2.5 border-r border-slate-200 text-right font-mono text-slate-700 hover:bg-sky-50 cursor-pointer"
                      >
                        {totalFixedAllowance > 0 ? (
                          <span className="font-bold text-emerald-700">
                            {new Intl.NumberFormat('vi-VN').format(totalFixedAllowance)} đ
                          </span>
                        ) : (
                          <span className="text-slate-400 hover:text-sky-600">+ Nhập PC</span>
                        )}
                      </td>

                      {/* Hợp đồng lao động */}
                      <td className="p-2.5 border-r border-slate-200">
                        <div className="font-bold text-slate-800 text-[11px] leading-snug">
                          {emp.contractType || 'HĐLĐ Không xác định thời hạn'}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          Số: {emp.contractNumber || 'Chưa cấp'}
                        </div>
                      </td>

                      {/* Thời hạn hợp đồng */}
                      <td className="p-2.5 border-r border-slate-200">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            contractInfo.status === 'UNLIMITED'
                              ? 'bg-blue-50 text-blue-800 border border-blue-200'
                              : contractInfo.status === 'EXPIRED'
                              ? 'bg-rose-100 text-rose-800 border border-rose-300 font-black animate-pulse'
                              : contractInfo.status === 'EXPIRING_SOON'
                              ? 'bg-amber-100 text-amber-900 border border-amber-300 font-bold'
                              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          }`}
                        >
                          {contractInfo.label}
                        </span>
                        {emp.contractEndDate && (
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            Hết hạn: {emp.contractEndDate}
                          </div>
                        )}
                      </td>

                      {/* Liên hệ (SĐT / Email) */}
                      <td className="p-2.5 border-r border-slate-200">
                        {emp.phone ? (
                          <div className="flex items-center gap-1 text-[11px] text-slate-800 font-mono font-medium">
                            <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{emp.phone}</span>
                          </div>
                        ) : null}
                        {emp.email ? (
                          <div className="flex items-center gap-1 text-[10px] text-slate-500 mt-0.5">
                            <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate max-w-[140px]">{emp.email}</span>
                          </div>
                        ) : null}
                        {!emp.phone && !emp.email && <span className="text-slate-400">—</span>}
                      </td>

                      {/* Tài khoản nhận lương (ATM) */}
                      <td className="p-2.5 border-r border-slate-200 font-mono text-[11px] text-slate-700">
                        <div className="font-bold">{emp.bankAccount || '—'}</div>
                        <div className="text-[10px] text-slate-500 font-sans">{emp.bankName || ''}</div>
                      </td>

                      {/* Trạng thái làm việc */}
                      <td className="p-2.5 border-r border-slate-200 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(emp)}
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold transition cursor-pointer ${
                            (emp.status || 'ACTIVE') === 'ACTIVE'
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                          }`}
                          title="Bấm để đổi trạng thái Đang làm việc / Nghỉ việc"
                        >
                          {(emp.status || 'ACTIVE') === 'ACTIVE' ? '🟢 Đang làm' : '🔴 Đã nghỉ'}
                        </button>
                      </td>

                      {/* Thao tác */}
                      <td className="p-2.5 text-center sticky right-0 bg-white hover:bg-sky-50/60 z-20 border-l border-slate-300 shadow-[-2px_0_4px_rgba(0,0,0,0.06)]">
                        <div className="flex items-center justify-center gap-1">
                          {/* Sửa chi tiết */}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEmployee(emp);
                              setIsModalOpen(true);
                            }}
                            className="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 rounded font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                            title="Chỉnh sửa chi tiết hồ sơ & hợp đồng"
                          >
                            <Edit2 className="w-3 h-3 text-sky-700" />
                            <span>Sửa</span>
                          </button>

                          {/* Đánh giá tăng lương */}
                          <button
                            type="button"
                            onClick={() => {
                              setSalaryReviewEmployee(emp);
                              setIsSalaryReviewOpen(true);
                            }}
                            className="p-1.5 text-amber-700 hover:bg-amber-100 rounded-lg transition cursor-pointer"
                            title="Quy trình tăng lương hàng năm & Phụ lục HĐLĐ"
                          >
                            <TrendingUp className="w-3.5 h-3.5" />
                          </button>

                          {/* Xóa nhân viên */}
                          <button
                            type="button"
                            onClick={() => setEmployeeToDelete(emp)}
                            className="px-2 py-1 bg-rose-50 hover:bg-rose-600 hover:text-white text-rose-700 border border-rose-300 rounded font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                            title="Xóa nhân viên này"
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
          </table>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: CHỈNH SỬA / THÊM MỚI NHÂN VIÊN */}
      {/* ========================================================================= */}
      {isModalOpen && (
        <EmployeeModal
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
            setEditingEmployee(null);
          }}
          onSave={(savedEmp) => {
            if (editingEmployee) {
              onUpdateEmployee(savedEmp);
              showToast(`Đang ghi cập nhật hồ sơ nhân viên ${savedEmp.fullName}...`);
            } else {
              onAddEmployee(savedEmp);
              showToast(`Đang ghi nhân viên mới ${savedEmp.fullName}...`);
            }
            setIsModalOpen(false);
            setEditingEmployee(null);
            if (onSaveData) {
              void Promise.resolve(onSaveData()).catch(() => {});
            }
          }}
          onDelete={(id) => {
            onDeleteEmployee(id);
            showToast('Đang xóa & đồng bộ nhân viên...');
            if (onSaveData) {
              void Promise.resolve(onSaveData()).catch(() => {});
            }
          }}
          initialData={editingEmployee}
          employee={editingEmployee}
          existingCodes={employees.map((e) => e.code)}
          departments={departments}
          config={config}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: QUY TRÌNH TĂNG LƯƠNG HÀNG NĂM & PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG */}
      {/* ========================================================================= */}
      {isSalaryReviewOpen && salaryReviewEmployee && (
        <AnnualSalaryReviewModal
          isOpen={isSalaryReviewOpen}
          onClose={() => {
            setIsSalaryReviewOpen(false);
            setSalaryReviewEmployee(null);
          }}
          employee={salaryReviewEmployee}
          config={config}
          onApplySalaryIncrease={handleApplySalaryIncrease}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: XÁC NHẬN XÓA NHÂN VIÊN */}
      {/* ========================================================================= */}
      {employeeToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-rose-50 border-b border-rose-200 p-4 flex items-center gap-3 text-rose-950">
              <div className="p-2 bg-rose-100 rounded-full shrink-0">
                <AlertCircle className="w-5 h-5 text-rose-600" />
              </div>
              <h3 className="font-bold text-sm uppercase">Xác nhận xóa nhân viên</h3>
            </div>
            <div className="p-5 text-xs text-slate-700 space-y-2">
              <p>
                Bạn có chắc chắn muốn xóa nhân viên{' '}
                <strong className="text-slate-900 font-bold">{employeeToDelete.fullName}</strong> ({employeeToDelete.code}) khỏi hệ thống?
              </p>
              <p className="text-slate-500 italic">
                Lưu ý: Thao tác này sẽ gỡ bỏ toàn bộ hồ sơ, dữ liệu chấm công và bảng lương của nhân sự này.
              </p>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEmployeeToDelete(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteEmployee(employeeToDelete.id);
                  setEmployeeToDelete(null);
                  showToast('Đang xóa & đồng bộ nhân viên...');
                  if (onSaveData) {
                    void Promise.resolve(onSaveData()).catch(() => {});
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition cursor-pointer"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: XÁC NHẬN KHÔI PHỤC DANH SÁCH MẪU BAN ĐẦU */}
      {/* ========================================================================= */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="bg-amber-50 border-b border-amber-200 p-4 flex items-center gap-3 text-amber-950">
              <div className="p-2 bg-amber-100 rounded-full shrink-0">
                <AlertCircle className="w-5 h-5 text-amber-600" />
              </div>
              <h3 className="font-bold text-sm uppercase">Khôi phục nhân viên mẫu</h3>
            </div>
            <div className="p-5 text-xs text-slate-700 space-y-2">
              <p>
                Bạn có chắc muốn khôi phục lại danh sách 19 nhân viên thường trực mẫu ban đầu của Phúc Nguyễn?
              </p>
              <p className="text-amber-800 font-medium">
                Mọi dữ liệu chỉnh sửa cục bộ hiện tại sẽ được thay thế bằng danh sách mẫu.
              </p>
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg transition cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onResetDefault) onResetDefault();
                  setShowResetConfirm(false);
                  showToast('Đã khôi phục lại danh sách nhân sự mẫu ban đầu!');
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg shadow-sm transition cursor-pointer"
              >
                Khôi phục mẫu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
