import React, { useState, useEffect } from 'react';
import {
  Database,
  Cloud,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  UploadCloud,
  DownloadCloud,
  FileCode,
  X,
  ExternalLink,
  Copy,
  Check,
  Key,
  Globe,
  Trash2,
  Sparkles,
  Server,
  Layers,
  ArrowRight,
  Eye,
  EyeOff,
  Download,
  Upload,
  Link2,
} from 'lucide-react';
import {
  isSupabaseConfigured,
  getSupabaseConfig,
  setSupabaseConfig,
  clearSupabaseConfig,
  extractSupabaseCredentialsFromAnyText,
  checkSupabaseConnection,
  syncAllDataToSupabase,
  loadCompanyConfigFromSupabase,
  loadEmployeesFromSupabase,
  loadSeasonalWorkersFromSupabase,
  fetchTeamWorkersFromSupabase,
  fetchProjectsFromSupabase,
  fetchSalaryAdvancesFromSupabase,
  getLastSyncedTime,
  getShareableConfigUrl,
  materializeSeasonalMonthlyAttendance,
  scanRecoverableSupabaseHistory,
  syncSeasonalWorkersToSupabase,
  isDefaultMockSeasonalWorkerList,
  exportFullCloudBackup,
  loadRecentDataHistory,
  restoreDataHistoryEntry,
  DataHistoryEntry,
  scanLostAttendanceDays,
  restoreLostAttendanceDays,
  LostAttendanceWorker,
  ConnectionHealth,
  FullSyncResult,
} from '../services/supabaseService';
import {
  CompanyConfig,
  Employee,
  SeasonalWorker,
  TeamWorker,
  Project,
  SalaryAdvance,
  PayrollRecord,
  AttendanceRecord,
} from '../types';
import { saveAllToServer } from '../services/backendSyncService';

interface SupabaseSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: CompanyConfig;
  employees: Employee[];
  seasonalWorkers: SeasonalWorker[];
  teamWorkers?: TeamWorker[];
  projects?: Project[];
  salaryAdvances?: SalaryAdvance[];
  onDataLoadedFromCloud?: (data: {
    config?: CompanyConfig;
    employees?: Employee[];
    seasonalWorkers?: SeasonalWorker[];
    teamWorkers?: TeamWorker[];
    projects?: Project[];
    salaryAdvances?: SalaryAdvance[];
  }) => void;
  onSyncSuccess?: () => void;
}

export const SupabaseSyncModal: React.FC<SupabaseSyncModalProps> = ({
  isOpen,
  onClose,
  config,
  employees,
  seasonalWorkers,
  teamWorkers = [],
  projects = [],
  salaryAdvances = [],
  onDataLoadedFromCloud,
  onSyncSuccess,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [isConfigured, setIsConfigured] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [healthResult, setHealthResult] = useState<ConnectionHealth | null>(null);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<FullSyncResult | null>(null);
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [loadStatus, setLoadStatus] = useState<string | null>(null);

  const [copiedSql, setCopiedSql] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedAnonKey, setCopiedAnonKey] = useState(false);
  const [showAnonKey, setShowAnonKey] = useState(false);
  const [quickPasteInput, setQuickPasteInput] = useState('');
  const [backupFileMsg, setBackupFileMsg] = useState<string | null>(null);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const { url, anonKey } = getSupabaseConfig();
      setUrlInput(url);
      setKeyInput(anonKey);
      setIsConfigured(isSupabaseConfigured());
      setLastSynced(getLastSyncedTime());
      setBackupFileMsg(null);

      if (url && anonKey) {
        handleRunCheck(url, anonKey);
      }
    }
  }, [isOpen]);

  const handleRunCheck = async (testUrl?: string, testKey?: string) => {
    setIsTesting(true);
    setSaveSuccessMsg(null);
    const extracted = extractSupabaseCredentialsFromAnyText(
      testUrl || quickPasteInput || urlInput,
      testKey || keyInput
    );
    const finalUrl = extracted ? extracted.url : testUrl || urlInput;
    const finalKey = extracted ? extracted.anonKey : testKey || keyInput;
    if (extracted) {
      setUrlInput(extracted.url);
      setKeyInput(extracted.anonKey);
    }
    const health = await checkSupabaseConnection(finalUrl, finalKey);
    setHealthResult(health);
    setIsTesting(false);
    return health;
  };

  const [confirmClearConfig, setConfirmClearConfig] = useState(false);

  // ===== Sao lưu Cloud & Lịch sử thay đổi =====
  const [cloudBackupMsg, setCloudBackupMsg] = useState<string | null>(null);
  const [isCloudBackupBusy, setIsCloudBackupBusy] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<DataHistoryEntry[] | null>(null);
  const [historyOnlyDeletes, setHistoryOnlyDeletes] = useState(false);
  const [restoringHistoryId, setRestoringHistoryId] = useState<number | null>(null);

  const HISTORY_TABLE_LABELS: Record<string, string> = {
    company_config: 'Thông tin công ty',
    employees: 'NV chính thức',
    seasonal_workers: 'NV thời vụ',
    team_workers: 'Tổ đội',
    projects: 'Dự án',
    payroll_records: 'Bản lương',
    salary_advances: 'Phiếu tạm ứng',
    attendance_records: 'Chấm công',
  };

  const describeHistoryRow = (h: DataHistoryEntry): string => {
    const d = h.old_data || {};
    const name = d.name || d.worker_name || d.team_name || d.full_name || d.advance_code || '';
    const code = d.code || d.worker_code || d.advance_code || h.row_id;
    const period =
      d.month && d.year ? ` • T${d.month}/${d.year}` : d.period_key ? ` • ${d.period_key}` : '';
    return `${name ? `${name} ` : ''}(${code})${period}`;
  };

  const handleDownloadCloudBackup = async () => {
    setIsCloudBackupBusy(true);
    setCloudBackupMsg('Đang tải toàn bộ dữ liệu trên Supabase...');
    try {
      const res = await exportFullCloudBackup();
      if (!res.success || !res.data) {
        setCloudBackupMsg(`Lỗi tải bản sao lưu: ${res.error || 'không rõ'}`);
        return;
      }
      const blob = new Blob([JSON.stringify(res.data, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      a.href = url;
      a.download = `PNCONS_SaoLuu_Cloud_${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      const c = res.counts || {};
      setCloudBackupMsg(
        `✓ Đã tải bản sao lưu Cloud: ${c.employees || 0} NV chính thức • ${c.seasonal_workers || 0} NV thời vụ • ${c.team_workers || 0} tổ đội • ${c.projects || 0} dự án • ${c.salary_advances || 0} phiếu ứng • ${c.attendance_records || 0} bản chấm công. Hãy lưu file này ở nơi an toàn (Google Drive, USB...).`
      );
    } catch (e: any) {
      setCloudBackupMsg(`Lỗi tải bản sao lưu: ${e?.message || String(e)}`);
    } finally {
      setIsCloudBackupBusy(false);
    }
  };

  const handleLoadHistory = async (onlyDeletes: boolean = historyOnlyDeletes) => {
    setIsCloudBackupBusy(true);
    try {
      const res = await loadRecentDataHistory(50, onlyDeletes);
      if (!res.success) {
        setHistoryEntries(null);
        setCloudBackupMsg(
          res.missingTable
            ? 'Chưa bật lịch sử thay đổi trên Supabase. Bấm "Copy toàn bộ mã SQL" ở cuối cửa sổ này, dán vào SQL Editor của Supabase và bấm Run (chạy 1 lần).'
            : `Lỗi đọc lịch sử: ${res.error}`
        );
        return;
      }
      setHistoryEntries(res.entries);
      if (res.entries.length === 0) setCloudBackupMsg('Chưa có thay đổi nào được ghi lại.');
      else setCloudBackupMsg(null);
    } finally {
      setIsCloudBackupBusy(false);
    }
  };

  const handleRestoreHistory = async (h: DataHistoryEntry) => {
    const label = `${HISTORY_TABLE_LABELS[h.table_name] || h.table_name}: ${describeHistoryRow(h)}`;
    if (!window.confirm(`Khôi phục phiên bản lúc ${new Date(h.changed_at).toLocaleString('vi-VN')}?\n\n${label}\n\nBản hiện tại vẫn được lưu lại trong lịch sử nên có thể hoàn tác.`)) {
      return;
    }
    setRestoringHistoryId(h.id);
    try {
      const res = await restoreDataHistoryEntry(h);
      if (!res.success) {
        setCloudBackupMsg(`Lỗi khôi phục: ${res.error}`);
        return;
      }
      setCloudBackupMsg(`✓ Đã khôi phục ${label}. Đang tải lại dữ liệu từ Cloud...`);
      await handleLoadFromCloud();
      await handleLoadHistory();
    } finally {
      setRestoringHistoryId(null);
    }
  };

  // ===== Tìm & khôi phục ngày công bị mất =====
  const [lostScanMonth, setLostScanMonth] = useState<number>(config.month || new Date().getMonth() + 1);
  const [lostScanYear, setLostScanYear] = useState<number>(config.year || new Date().getFullYear());
  const [lostWorkers, setLostWorkers] = useState<LostAttendanceWorker[] | null>(null);
  const [lostSelected, setLostSelected] = useState<Record<string, boolean>>({});
  const [lostMsg, setLostMsg] = useState<string | null>(null);
  const [isLostBusy, setIsLostBusy] = useState(false);
  const lostKey = (w: LostAttendanceWorker, day: number) => `${w.workerCode}_${w.year}_${w.month}_${day}`;
  const fmtLostDate = (w: LostAttendanceWorker, day: number) =>
    `${String(day).padStart(2, '0')}/${String(w.month).padStart(2, '0')}`;

  const handleScanLostDays = async () => {
    setIsLostBusy(true);
    setLostMsg('Đang so sánh chấm công hiện tại với lịch sử đã lưu...');
    setLostWorkers(null);
    try {
      // Quét cả tháng trước để bắt được ngày giáp hạt của tuần vắt tháng (vd: 30/11 trong Tuần 1 tháng 12)
      const prevM = lostScanMonth === 1 ? 12 : lostScanMonth - 1;
      const prevY = lostScanMonth === 1 ? lostScanYear - 1 : lostScanYear;
      const res = await scanLostAttendanceDays([
        { month: prevM, year: prevY },
        { month: lostScanMonth, year: lostScanYear },
      ]);
      if (!res.success) {
        setLostMsg(
          res.missingTable
            ? 'Chưa bật lịch sử thay đổi trên Supabase nên không tìm lại được ngày đã mất. Hãy chạy supabase_history.sql (xem mục Lịch sử bên trên) để từ nay về sau luôn khôi phục được.'
            : `Lỗi khi quét: ${res.error}`
        );
        return;
      }
      const sel: Record<string, boolean> = {};
      res.workers.forEach((w) => w.lostDays.forEach((d) => (sel[lostKey(w, d.day)] = true)));
      setLostSelected(sel);
      setLostWorkers(res.workers);
      setLostMsg(
        res.workers.length === 0
          ? `✓ Không thấy ngày công nào bị mất trong tháng ${prevM}/${prevY} và ${lostScanMonth}/${lostScanYear}.`
          : `Tìm thấy ${res.workers.length} người có ngày công từng được lưu nhưng nay không còn. Kiểm tra lại, bỏ chọn ngày nào bạn đã cố ý xóa, rồi bấm Khôi phục.`
      );
    } finally {
      setIsLostBusy(false);
    }
  };

  const handleRestoreLostDays = async () => {
    if (!lostWorkers) return;
    const items = lostWorkers
      .map((w) => ({
        workerCode: w.workerCode,
        workerName: w.workerName,
        workerType: w.workerType,
        month: w.month,
        year: w.year,
        days: w.lostDays.filter((d) => lostSelected[lostKey(w, d.day)]),
      }))
      .filter((it) => it.days.length > 0);
    const totalDays = items.reduce((s, it) => s + it.days.length, 0);
    if (totalDays === 0) {
      setLostMsg('Chưa chọn ngày nào để khôi phục.');
      return;
    }
    if (!window.confirm(`Đưa lại ${totalDays} ngày công cho ${items.length} người lên Cloud?\n\nChỉ thêm lại những ngày đang trống, không sửa ngày nào đang có.`)) {
      return;
    }
    setIsLostBusy(true);
    try {
      const res = await restoreLostAttendanceDays(items);
      if (!res.success) {
        setLostMsg(`Lỗi khôi phục: ${res.error}`);
        return;
      }
      setLostMsg(`✓ Đã khôi phục ${res.restoredDays} ngày công. Đang tải lại dữ liệu từ Cloud...`);
      setLostWorkers(null);
      await handleLoadFromCloud();
      setLostMsg(`✓ Đã khôi phục ${res.restoredDays} ngày công và tải lại dữ liệu. Mở Bản Lương để kiểm tra lại.`);
    } finally {
      setIsLostBusy(false);
    }
  };

  const handleExportBackupJson = () => {
    try {
      const sbCfg = getSupabaseConfig();
      const payload = {
        version: '2.4',
        exportedAt: new Date().toISOString(),
        supabaseConfig: sbCfg.url && sbCfg.anonKey ? sbCfg : undefined,
        config,
        employees,
        seasonalWorkers,
        teamWorkers,
        projects,
        salaryAdvances,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const periodSlug = (config.periodCode || '11_2026').replace(/\//g, '_');
      a.href = downloadUrl;
      a.download = `PNCONS_Backup_DayDu_${periodSlug}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(downloadUrl);
      setBackupFileMsg(
        `✓ Đã xuất file sao lưu đầy đủ (${employees.length} NV chính thức • ${seasonalWorkers.length} NV thời vụ • ${projects.length} dự án)! Hãy qua tab/máy cần nhận chọn "Nhập File Backup (.json)".`
      );
    } catch (err: any) {
      setBackupFileMsg(`Lỗi khi xuất file: ${err.message || String(err)}`);
    }
  };

  const handleImportBackupJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || typeof parsed !== 'object') {
          setBackupFileMsg('File không hợp lệ. Vui lòng chọn đúng file .json xuất từ hệ thống PNCONS.');
          return;
        }
        const impEmps = Array.isArray(parsed.employees) ? parsed.employees : undefined;
        const impSeas = Array.isArray(parsed.seasonalWorkers) ? parsed.seasonalWorkers : undefined;
        const impTeams = Array.isArray(parsed.teamWorkers) ? parsed.teamWorkers : undefined;
        const impProjs = Array.isArray(parsed.projects) ? parsed.projects : undefined;
        const impAdvs = Array.isArray(parsed.salaryAdvances) ? parsed.salaryAdvances : undefined;
        const impCfg = parsed.config && typeof parsed.config === 'object' ? parsed.config : undefined;

        const sbUrl = parsed.supabaseConfig?.url || impCfg?.supabaseUrl;
        const sbKey = parsed.supabaseConfig?.anonKey || impCfg?.supabaseAnonKey;
        if (sbUrl && sbKey) {
          setSupabaseConfig(sbUrl, sbKey);
          setUrlInput(sbUrl);
          setKeyInput(sbKey);
          setIsConfigured(true);
        }

        if (onDataLoadedFromCloud) {
          onDataLoadedFromCloud({
            config: impCfg,
            employees: impEmps,
            seasonalWorkers: impSeas,
            teamWorkers: impTeams,
            projects: impProjs,
            salaryAdvances: impAdvs,
          });
        }
        setBackupFileMsg(
          `✓ Đã khôi phục & đồng bộ thành công từ file (${impEmps?.length || 0} NV chính thức • ${impSeas?.length || 0} NV thời vụ • ${impProjs?.length || 0} dự án)!`
        );
      } catch (err: any) {
        setBackupFileMsg(`Không đọc được file .json: ${err.message || String(err)}`);
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  /**
   * Lưu cấu hình, kiểm tra kết nối và ĐỒNG BỘ THÔNG MINH:
   * - Nếu trên Supabase Cloud ĐÃ CÓ DỮ LIỆU -> Tự động KÉO dữ liệu từ Cloud về máy này (tuyệt đối không lấy dữ liệu mẫu ghi đè mất dữ liệu thật trên Cloud!).
   * - Nếu Supabase Cloud ĐANG TRỐNG (0 nhân viên & 0 thời vụ) -> Tự động ĐẨY dữ liệu hiện tại lên Cloud để khởi tạo.
   */
  const handleSaveAndSyncNow = async (overrideRawText?: string) => {
    const candidateSource =
      typeof overrideRawText === 'string' && overrideRawText.trim()
        ? overrideRawText
        : quickPasteInput.trim()
        ? quickPasteInput
        : urlInput;
    const extracted = extractSupabaseCredentialsFromAnyText(candidateSource, keyInput);

    const rawUrl = (extracted ? extracted.url : urlInput).trim().replace(/\/+$/, '');
    const rawKey = (extracted ? extracted.anonKey : keyInput).trim();

    if (!rawUrl || !rawKey) {
      setHealthResult({
        connected: false,
        message:
          'Vui lòng dán "Link Máy 2" vào ô kết nối nhanh phía trên, hoặc điền đầy đủ cả Supabase Project URL và Anon Public Key.',
        url: rawUrl,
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
      });
      return;
    }

    if (!rawUrl.startsWith('https://')) {
      setHealthResult({
        connected: false,
        message: 'Supabase Project URL phải bắt đầu bằng https:// (Ví dụ: https://xxxx.supabase.co)',
        url: rawUrl,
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
      });
      return;
    }

    setSupabaseConfig(rawUrl, rawKey);
    setIsConfigured(true);
    setUrlInput(rawUrl);
    setKeyInput(rawKey);
    setQuickPasteInput('');

    setIsTesting(true);
    setSaveSuccessMsg('Đang kiểm tra kết nối tới cơ sở dữ liệu Supabase...');

    const health = await checkSupabaseConnection(rawUrl, rawKey);
    setHealthResult(health);
    setIsTesting(false);

    if (health.connected) {
      const cloudHasData =
        (health.tables.employees?.count || 0) > 0 ||
        (health.tables.seasonal_workers?.count || 0) > 0 ||
        (health.tables.team_workers?.count || 0) > 0 ||
        (health.tables.projects?.count || 0) > 0 ||
        (health.tables.salary_advances?.count || 0) > 0 ||
        (health.tables.attendance_records?.count || 0) > 0;

      if (cloudHasData) {
        // Cloud đã có dữ liệu -> TỰ ĐỘNG TẢI VỀ MÁY NÀY để đồng bộ Bản Lương & Nhân Sự ngay lập tức!
        setIsSyncing(true);
        setSaveSuccessMsg('Kết nối thành công! Phát hiện dữ liệu trên Cloud — đang tự động đồng bộ về máy...');
        try {
          const [cloudCfg, cloudEmp, cloudSea, cloudTeam, cloudProj, cloudAdv] = await Promise.all([
            loadCompanyConfigFromSupabase(),
            loadEmployeesFromSupabase(config.periodCode),
            loadSeasonalWorkersFromSupabase(config.periodCode),
            fetchTeamWorkersFromSupabase(config.periodCode),
            fetchProjectsFromSupabase(),
            fetchSalaryAdvancesFromSupabase(config.periodCode),
          ]);

          // Tải đúng những gì đang có trên Cloud. KHÔNG tự tái tạo công nhân từ bảng lương / chấm công lịch sử
          // (có thể đưa lại người đã bị xóa). Muốn khôi phục thì dùng nút khôi phục riêng.
          const finalCloudSea = cloudSea || undefined;
          const recoverySummary = '';

          if (onDataLoadedFromCloud) {
            onDataLoadedFromCloud({
              config: cloudCfg || undefined,
              employees: cloudEmp || undefined,
              seasonalWorkers: finalCloudSea,
              teamWorkers: cloudTeam !== null ? cloudTeam : undefined,
              projects: cloudProj || undefined,
              salaryAdvances: cloudAdv !== null ? cloudAdv : undefined,
            });
          }

          setLastSynced(getLastSyncedTime());
          setSaveSuccessMsg(
            `✓ Đã kết nối & đồng bộ thành công từ Supabase Cloud (${cloudEmp?.length || 0} NV chính thức • ${finalCloudSea?.length || 0} NV thời vụ • ${cloudProj?.length || 0} dự án)!${recoverySummary}`
          );
          setLoadStatus(
            `Đã tải từ Cloud: ${cloudEmp?.length || 0} NV chính thức, ${finalCloudSea?.length || 0} công nhân thời vụ, ${cloudProj?.length || 0} dự án!${recoverySummary}`
          );
        } catch (err: any) {
          setSaveSuccessMsg(`Lỗi khi tải dữ liệu từ Cloud: ${err.message || String(err)}`);
        } finally {
          setIsSyncing(false);
        }
      } else {
        // Cloud mới tạo đang rỗng -> Đẩy dữ liệu hiện tại lên Cloud
        setIsSyncing(true);
        setSaveSuccessMsg('Kết nối thành công! Cloud đang trống — đang khởi tạo dữ liệu lên Supabase...');

        try {
          const report = await syncAllDataToSupabase(
            config,
            employees,
            seasonalWorkers,
            teamWorkers,
            projects,
            salaryAdvances
          );
          setSyncReport(report);
          setLastSynced(getLastSyncedTime());
          saveAllToServer(config, employees, seasonalWorkers, projects, teamWorkers, salaryAdvances).catch(() => {});

          if (report.success) {
            setSaveSuccessMsg(
              `✓ Đã khởi tạo & đồng bộ 100% lên Supabase Cloud (${report.employees.count} NV • ${report.seasonalWorkers.count} Thợ • ${projects.length} Dự án)!`
            );
            if (onSyncSuccess) onSyncSuccess();
          } else {
            setSaveSuccessMsg('Có bảng chưa đồng bộ hoàn tất, vui lòng xem chi tiết bên dưới.');
          }
        } catch (err: any) {
          setSaveSuccessMsg(`Lỗi khi đẩy dữ liệu: ${err.message || String(err)}`);
        } finally {
          setIsSyncing(false);
        }
      }
    } else {
      setSaveSuccessMsg(null);
    }
  };

  /**
   * Đẩy dữ liệu hiện tại lên Cloud thủ công
   */
  const handlePushCurrentData = async () => {
    setIsSyncing(true);
    setSaveSuccessMsg(null);
    try {
      // Tạo danh sách bản ghi bảng lương đồng bộ lên payroll_records
      const payrollPayload: PayrollRecord[] = [
        ...employees.map((e) => ({
          id: `PR-EMP-${config.periodCode.replace('/', '_')}-${e.code}`,
          periodType: 'MONTH' as const,
          periodCode: config.periodCode,
          workerType: 'PERMANENT' as const,
          workerId: e.id,
          workerCode: e.code,
          workerName: e.fullName,
          departmentOrProject: e.department,
          standardWorkDays: e.standardWorkDays || 26,
          actualWorkDays: e.actualWorkDays || 0,
          baseSalaryOrRate: e.baseSalary || 0,
          salaryByDays: e.salaryByActualDays || 0,
          overtimeHours: e.overtimeHours || 0,
          overtimePay: e.overtimePay || 0,
          allowances: (e.responsibilityAllowance || 0) + (e.projectAllowance || 0) + (e.mealAllowance || 0) + (e.phoneTravelAllowance || 0),
          bonuses: e.kpiBonus || 0,
          totalIncome: e.totalIncome || 0,
          insuranceDeduction: e.totalInsurance || 0,
          taxDeduction: e.personalIncomeTax || 0,
          advancePayment: e.advancePayment || 0,
          totalDeductions: e.totalDeductions || 0,
          netSalary: e.netSalary || 0,
          bankAccount: e.bankAccount,
          bankName: e.bankName,
        })),
        ...seasonalWorkers.map((w) => ({
          id: `PR-SEA-${config.periodCode.replace('/', '_')}-${w.code}`,
          periodType: 'MONTH' as const,
          periodCode: config.periodCode,
          workerType: (w.payrollCycleType === 'TEAM' ? 'TEAM' : 'SEASONAL') as 'TEAM' | 'SEASONAL',
          workerId: w.id,
          workerCode: w.code,
          workerName: w.fullName,
          departmentOrProject: w.project || w.trade,
          standardWorkDays: 26,
          actualWorkDays: w.actualWorkDays || 0,
          baseSalaryOrRate: w.dailyRate || 0,
          salaryByDays: w.salaryByDays || 0,
          overtimeHours: w.overtimeHours || 0,
          overtimePay: w.overtimePay || 0,
          allowances: (w.mealAllowance || 0) + (w.travelSafetyAllowance || 0),
          bonuses: w.otherBonus || 0,
          totalIncome: w.totalIncome || 0,
          taxDeduction: w.personalIncomeTax || 0,
          advancePayment: w.advancePayment || 0,
          totalDeductions: w.totalDeductions || 0,
          netSalary: w.netSalary || 0,
          bankAccount: w.bankAccount,
          bankName: w.bankName,
        })),
        ...teamWorkers.map((t) => ({
          id: `PR-TEAM-${config.periodCode.replace('/', '_')}-${t.code}`,
          periodType: 'MONTH' as const,
          periodCode: config.periodCode,
          workerType: 'TEAM' as const,
          workerId: t.id,
          workerCode: t.code,
          workerName: t.teamName,
          departmentOrProject: t.project || 'Công trình',
          actualWorkDays: t.actualWorkDays || 0,
          baseSalaryOrRate: t.unitRate || 0,
          salaryByDays: t.salaryByDays || 0,
          overtimeHours: t.overtimeHours || 0,
          overtimePay: t.overtimePay || 0,
          allowances: t.mealAllowance || 0,
          bonuses: t.otherBonus || 0,
          totalIncome: t.totalIncome || 0,
          advancePayment: t.advancePayment || 0,
          totalDeductions: t.totalDeductions || 0,
          netSalary: t.netSalary || 0,
          bankAccount: t.bankAccount,
          bankName: t.bankName,
        })),
      ];

      // Tạo danh sách bản ghi chấm công đồng bộ lên attendance_records cho các thợ thời vụ chấm công theo ngày
      const attendancePayload: AttendanceRecord[] = [];
      seasonalWorkers.forEach((rawW) => {
        if (rawW.payrollCycleType === 'TEAM') return;
        const w = materializeSeasonalMonthlyAttendance(rawW, config.periodCode);
        if (w.monthlyAttendance) {
          Object.entries(w.monthlyAttendance).forEach(([, mRec]: [string, any]) => {
            if (mRec && mRec.month && mRec.year) {
              const mStr = String(mRec.month).padStart(2, '0');
              attendancePayload.push({
                id: `ATT-SEA-${mRec.year}-${mStr}-${w.code}`,
                workerType: 'SEASONAL' as const,
                workerCode: w.code,
                workerName: w.fullName,
                projectCode: w.project,
                month: Number(mRec.month),
                year: Number(mRec.year),
                periodKey: `${mStr}/${mRec.year}`,
                totalWorkDays: Number(mRec.totalWorkDays || 0),
                totalOtHours: Number(mRec.totalOtHours || 0),
                attendanceData: mRec.days || {},
              });
            }
          });
        }
      });

      const report = await syncAllDataToSupabase(
        config,
        employees,
        seasonalWorkers,
        teamWorkers,
        projects,
        salaryAdvances,
        payrollPayload,
        attendancePayload
      );
      setSyncReport(report);
      setLastSynced(getLastSyncedTime());

      if (healthResult) {
        setHealthResult({
          ...healthResult,
          tables: {
            company_config: { exists: true, count: 1 },
            employees: { exists: true, count: employees.length },
            seasonal_workers: { exists: true, count: seasonalWorkers.length },
            team_workers: { exists: true, count: teamWorkers.length },
            projects: { exists: true, count: projects.length },
            payroll_records: { exists: true, count: payrollPayload.length },
            salary_advances: { exists: true, count: salaryAdvances.length },
            attendance_records: { exists: true, count: attendancePayload.length },
          },
        });
      }

      saveAllToServer(config, employees, seasonalWorkers, projects, teamWorkers, salaryAdvances).catch(() => {});
      setSaveSuccessMsg(
        report.success
          ? `✓ Đã đẩy toàn bộ dữ liệu hiện tại lên Supabase Cloud (${report.employees.count} NV • ${report.seasonalWorkers.count} Thợ • ${projects.length} Dự án)!`
          : 'Có bảng chưa đồng bộ hoàn tất, vui lòng kiểm tra chi tiết bên dưới.'
      );
      if (report.success && onSyncSuccess) onSyncSuccess();
    } catch (e: any) {
      setSaveSuccessMsg(`Lỗi khi đẩy dữ liệu: ${e.message || String(e)}`);
    } finally {
      setIsSyncing(false);
    }
  };

  /**
   * Kéo dữ liệu từ Cloud về
   */
  const handleLoadFromCloud = async () => {
    setIsSyncing(true);
    setLoadStatus('Đang kéo toàn bộ dữ liệu từ Supabase Cloud về máy...');

    try {
      const [cloudCfg, cloudEmp, cloudSea, cloudTeam, cloudProj, cloudAdv] = await Promise.all([
        loadCompanyConfigFromSupabase(),
        loadEmployeesFromSupabase(config.periodCode),
        loadSeasonalWorkersFromSupabase(config.periodCode),
        fetchTeamWorkersFromSupabase(config.periodCode),
        fetchProjectsFromSupabase(),
        fetchSalaryAdvancesFromSupabase(config.periodCode),
      ]);

      if (onDataLoadedFromCloud) {
        onDataLoadedFromCloud({
          config: cloudCfg || undefined,
          employees: cloudEmp || undefined,
          seasonalWorkers: cloudSea || undefined,
          teamWorkers: cloudTeam !== null ? cloudTeam : undefined,
          projects: cloudProj || undefined,
          salaryAdvances: cloudAdv !== null ? cloudAdv : undefined,
        });
      }

      setLoadStatus(
        `✓ Nạp thành công: ${cloudEmp?.length || 0} nhân sự chính thức, ${
          cloudSea?.length || 0
        } công nhân thời vụ, ${cloudTeam?.length || 0} tổ đội, ${cloudProj?.length || 0} dự án!`
      );
    } catch (e: any) {
      setLoadStatus(`Lỗi khi nạp dữ liệu: ${e.message || String(e)}`);
    } finally {
      setIsSyncing(false);
    }
  };

  /**
   * Quét toàn bộ bảng lịch sử (payroll_records, attendance_records, salary_advances) để khôi phục công nhân thật
   */
  const handleRecoverFromHistory = async () => {
    setIsSyncing(true);
    setLoadStatus('Đang quét toàn bộ lịch sử bảng lương, chấm công, tạm ứng & bộ nhớ đệm trình duyệt để khôi phục...');
    try {
      const m = config.month || 11;
      const y = config.year || 2026;
      const scan = await scanRecoverableSupabaseHistory(m, y);
      if (!scan.connected) {
        setLoadStatus(`Không thể kết nối Supabase: ${scan.error || 'Vui lòng kiểm tra URL & Key.'}`);
        return;
      }
      if (scan.recoverableSeasonalWorkers.length === 0) {
        setLoadStatus(
          `Đã quét xong (${scan.tableCounts.payroll_records} dòng bảng lương, ${scan.tableCounts.attendance_records} bản chấm công, ${scan.tableCounts.salary_advances} phiếu ứng) nhưng không tìm thấy bản ghi công nhân thật nào khác ngoài 12 thợ mẫu trên dự án Supabase này.`
        );
        return;
      }
      // Giữ lại mọi ngày chấm công đang có sẵn trên màn hình nếu có
      const currentByCode = new Map<string, SeasonalWorker>();
      seasonalWorkers.forEach((cw) => {
        if (cw?.code && !isDefaultMockSeasonalWorkerList([cw])) {
          currentByCode.set(cw.code.trim().toUpperCase().replace(/\s+/g, ''), cw);
        }
      });
      const mergedRecovered = scan.recoverableSeasonalWorkers.map((rw) => {
        const key = String(rw.code || '').trim().toUpperCase().replace(/\s+/g, '');
        const existing = currentByCode.get(key);
        if (!existing) return rw;
        const mergedMonthly = { ...(rw.monthlyAttendance || {}) };
        Object.entries(existing.monthlyAttendance || {}).forEach(([mk, mRec]) => {
          const exDays = mRec?.days ? Object.keys(mRec.days).length : 0;
          const rwDays = mergedMonthly[mk]?.days ? Object.keys(mergedMonthly[mk].days).length : 0;
          if (exDays > rwDays && mRec) {
            mergedMonthly[mk] = mRec;
          }
        });
        return {
          ...existing,
          ...rw,
          monthlyAttendance: mergedMonthly,
          periodRecords: {
            ...(existing.periodRecords || {}),
            ...(rw.periodRecords || {}),
          },
        };
      });
      const syncRes = await syncSeasonalWorkersToSupabase(
        mergedRecovered,
        config.periodCode
      );
      if (onDataLoadedFromCloud) {
        onDataLoadedFromCloud({
          seasonalWorkers: mergedRecovered,
        });
      }
      setLoadStatus(
        `✓ Khôi phục thành công ${mergedRecovered.length} công nhân thật (từ ${scan.sourceCounts.payrollRecords} dòng bảng lương, ${scan.sourceCounts.attendanceRecords} bản chấm công & ${scan.sourceCounts.salaryAdvances} phiếu ứng)${
          syncRes.success ? ' và đã đồng bộ lại lên Supabase!' : '!'
        }`
      );
    } catch (e: any) {
      setLoadStatus(`Lỗi khi quét khôi phục: ${e.message || String(e)}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClear = () => {
    if (!confirmClearConfig) {
      setConfirmClearConfig(true);
      setTimeout(() => setConfirmClearConfig(false), 4500);
      return;
    }
    setConfirmClearConfig(false);
    clearSupabaseConfig();
    setUrlInput('');
    setKeyInput('');
    setIsConfigured(false);
    setHealthResult(null);
    setSyncReport(null);
    setSaveSuccessMsg('Đã hủy cấu hình Supabase trên trình duyệt này.');
  };

  const copySqlSchema = () => {
    const sqlContent = `-- ========================================================================
-- CÔNG TY TNHH XÂY DỰNG - CƠ ĐIỆN PHÚC NGUYÊN (PNCONS)
-- HỆ THỐNG SUPABASE SCHEMA TOÀN DIỆN CHO 8 BẢNG / SHEETS RIÊNG BIỆT
-- 1. company_config   : Cấu hình thông tin công ty Phúc Nguyên
-- 2. employees        : Danh sách nhân viên chính thức
-- 3. seasonal_workers : Danh sách nhân lực thời vụ
-- 4. team_workers     : Danh sách nhân viên tổ đội
-- 5. projects         : Danh sách dự án & công trình
-- 6. payroll_records  : Bản lương đa chu kỳ (Tuần, Tháng, Quý, Năm)
-- 7. salary_advances  : Bản lương ứng theo nhân viên
-- 8. attendance_records: Bản chấm công chi tiết 3 khối nhân sự
-- ========================================================================

-- 1. BẢNG THÔNG TIN CÔNG TY PHÚC NGUYÊN
CREATE TABLE IF NOT EXISTS public.company_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  name TEXT NOT NULL DEFAULT 'CÔNG TY TNHH XÂY DỰNG- CƠ ĐIỆN PHÚC NGUYÊN',
  address TEXT DEFAULT '226/22/18 Đường Số 8, KP3, Linh Xuân, Tp. Hồ Chí Minh',
  tax_code TEXT DEFAULT '0315486790',
  phone TEXT DEFAULT '(028) 3896 1234',
  email TEXT DEFAULT 'pncons.management@gmail.com',
  director_name TEXT DEFAULT 'Nguyễn Văn Phúc',
  bank_account TEXT DEFAULT '1903456789012',
  bank_name TEXT DEFAULT 'Techcombank - CN Linh Trung',
  period TEXT DEFAULT 'Kỳ lương tháng 09 năm 2026',
  period_code TEXT DEFAULT '09/2026',
  payment_date TEXT DEFAULT '05/10/2026',
  standard_work_days NUMERIC DEFAULT 26,
  form_number TEXT DEFAULT 'Mẫu số: 02-LĐTL',
  zalo_oa JSONB DEFAULT '{}'::jsonb,
  config_json JSONB DEFAULT '{}'::jsonb,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 2. BẢNG NHÂN VIÊN CHÍNH THỨC
CREATE TABLE IF NOT EXISTS public.employees (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  title TEXT,
  department TEXT,
  phone TEXT,
  email TEXT,
  tax_code TEXT,
  id_card TEXT,
  bank_account TEXT,
  bank_name TEXT,
  join_date TEXT,
  status TEXT DEFAULT 'ACTIVE',
  contract_type TEXT,
  salary_type TEXT DEFAULT 'MONTHLY',
  base_salary NUMERIC DEFAULT 0,
  insurance_salary NUMERIC DEFAULT 0,
  standard_work_days NUMERIC DEFAULT 26,
  actual_work_days NUMERIC DEFAULT 0,
  overtime_hours NUMERIC DEFAULT 0,
  overtime_pay NUMERIC DEFAULT 0,
  responsibility_allowance NUMERIC DEFAULT 0,
  project_allowance NUMERIC DEFAULT 0,
  meal_allowance NUMERIC DEFAULT 0,
  phone_travel_allowance NUMERIC DEFAULT 0,
  kpi_bonus NUMERIC DEFAULT 0,
  total_income NUMERIC DEFAULT 0,
  advance_payment NUMERIC DEFAULT 0,
  total_insurance NUMERIC DEFAULT 0,
  union_fee NUMERIC DEFAULT 0,
  net_salary NUMERIC DEFAULT 0,
  period_code TEXT DEFAULT '09/2026',
  sort_order INTEGER DEFAULT 0,
  employee_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 3. BẢNG NHÂN LỰC THỜI VỤ
CREATE TABLE IF NOT EXISTS public.seasonal_workers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  trade TEXT,
  skill_level TEXT,
  project TEXT,
  team_name TEXT,
  phone TEXT,
  id_card TEXT,
  bank_account TEXT,
  bank_name TEXT,
  payment_method TEXT DEFAULT 'BANK',
  daily_rate NUMERIC DEFAULT 0,
  actual_work_days NUMERIC DEFAULT 0,
  overtime_hours NUMERIC DEFAULT 0,
  overtime_pay NUMERIC DEFAULT 0,
  meal_allowance NUMERIC DEFAULT 0,
  travel_safety_allowance NUMERIC DEFAULT 0,
  other_bonus NUMERIC DEFAULT 0,
  total_income NUMERIC DEFAULT 0,
  advance_payment NUMERIC DEFAULT 0,
  personal_income_tax NUMERIC DEFAULT 0,
  total_deductions NUMERIC DEFAULT 0,
  net_salary NUMERIC DEFAULT 0,
  status TEXT DEFAULT 'ACTIVE',
  payroll_cycle_type TEXT DEFAULT '1_WEEK',
  period_code TEXT DEFAULT '09/2026',
  sort_order INTEGER DEFAULT 0,
  worker_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 4. BẢNG NHÂN VIÊN TỔ ĐỘI
CREATE TABLE IF NOT EXISTS public.team_workers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  team_name TEXT NOT NULL,
  leader_name TEXT NOT NULL,
  phone TEXT,
  id_card TEXT,
  bank_account TEXT,
  bank_name TEXT,
  project TEXT,
  worker_count INTEGER DEFAULT 1,
  payment_method TEXT DEFAULT 'BANK',
  rate_type TEXT DEFAULT 'DAILY',
  unit_rate NUMERIC DEFAULT 0,
  actual_work_days NUMERIC DEFAULT 0,
  overtime_hours NUMERIC DEFAULT 0,
  overtime_pay NUMERIC DEFAULT 0,
  salary_by_days NUMERIC DEFAULT 0,
  meal_allowance NUMERIC DEFAULT 0,
  other_bonus NUMERIC DEFAULT 0,
  total_income NUMERIC DEFAULT 0,
  advance_payment NUMERIC DEFAULT 0,
  total_deductions NUMERIC DEFAULT 0,
  net_salary NUMERIC DEFAULT 0,
  status TEXT DEFAULT 'ACTIVE',
  period_key TEXT DEFAULT '09/2026',
  notes TEXT,
  sort_order INTEGER DEFAULT 0,
  team_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 5. BẢNG DANH SÁCH DỰ ÁN
CREATE TABLE IF NOT EXISTS public.projects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  location TEXT,
  investor TEXT,
  contract_value NUMERIC DEFAULT 0,
  labor_budget NUMERIC DEFAULT 0,
  actual_labor_cost NUMERIC DEFAULT 0,
  start_date TEXT,
  end_date TEXT,
  manager_name TEXT,
  status TEXT DEFAULT 'IN_PROGRESS',
  description TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 6. BẢNG BẢN LƯƠNG ĐA CHU KỲ (Tuần, Tháng, Quý, Năm)
CREATE TABLE IF NOT EXISTS public.payroll_records (
  id TEXT PRIMARY KEY,
  period_type TEXT NOT NULL DEFAULT 'MONTH',
  period_code TEXT NOT NULL,
  worker_type TEXT NOT NULL DEFAULT 'PERMANENT',
  worker_id TEXT NOT NULL,
  worker_code TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  department_or_project TEXT,
  standard_work_days NUMERIC DEFAULT 26,
  actual_work_days NUMERIC DEFAULT 0,
  base_salary_or_rate NUMERIC DEFAULT 0,
  salary_by_days NUMERIC DEFAULT 0,
  overtime_hours NUMERIC DEFAULT 0,
  overtime_pay NUMERIC DEFAULT 0,
  allowances NUMERIC DEFAULT 0,
  bonuses NUMERIC DEFAULT 0,
  total_income NUMERIC DEFAULT 0,
  insurance_deduction NUMERIC DEFAULT 0,
  tax_deduction NUMERIC DEFAULT 0,
  advance_payment NUMERIC DEFAULT 0,
  total_deductions NUMERIC DEFAULT 0,
  net_salary NUMERIC DEFAULT 0,
  payment_method TEXT DEFAULT 'BANK',
  bank_account TEXT,
  bank_name TEXT,
  payment_status TEXT DEFAULT 'PENDING',
  notes TEXT,
  payroll_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 7. BẢNG BẢN LƯƠNG ỨNG / TẠM ỨNG
CREATE TABLE IF NOT EXISTS public.salary_advances (
  id TEXT PRIMARY KEY,
  advance_code TEXT NOT NULL UNIQUE,
  target_type TEXT NOT NULL DEFAULT 'PERMANENT',
  worker_id TEXT NOT NULL,
  worker_code TEXT NOT NULL,
  worker_name TEXT NOT NULL,
  department_or_project TEXT,
  amount NUMERIC DEFAULT 0,
  request_date TEXT NOT NULL,
  payment_date TEXT,
  reason TEXT,
  payment_method TEXT DEFAULT 'BANK',
  status TEXT DEFAULT 'APPROVED',
  approved_by TEXT,
  period_key TEXT NOT NULL DEFAULT '09/2026',
  notes TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now())
);

-- 8. BẢNG BẢN CHẤM CÔNG CHI TIẾT
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id TEXT PRIMARY KEY,
  worker_type TEXT NOT NULL DEFAULT 'PERMANENT',
  worker_code TEXT NOT NULL,
  worker_name TEXT,
  project_code TEXT,
  month INTEGER NOT NULL,
  year INTEGER NOT NULL,
  period_key TEXT,
  total_work_days NUMERIC DEFAULT 0,
  total_ot_hours NUMERIC DEFAULT 0,
  attendance_data JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()),
  CONSTRAINT unique_worker_month_year UNIQUE (worker_code, month, year, period_key)
);

-- KÍCH HOẠT ROW LEVEL SECURITY (RLS) VÀ CHÍNH SÁCH TRUY CẬP
ALTER TABLE public.company_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasonal_workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_workers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salary_advances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['company_config', 'employees', 'seasonal_workers', 'team_workers', 'projects', 'payroll_records', 'salary_advances', 'attendance_records'])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Public access to %I" ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE POLICY "Public access to %I" ON public.%I FOR ALL TO anon USING (true) WITH CHECK (true);', tbl, tbl);
  END LOOP;
END
$$;

-- =====================================================================
-- SAO LƯU TỰ ĐỘNG: LỊCH SỬ THAY ĐỔI DỮ LIỆU (data_history)
-- Mỗi khi 1 dòng bị SỬA hoặc XÓA ở 8 bảng chính, bản CŨ của dòng đó được
-- tự động lưu vào bảng data_history (giữ 90 ngày) để có thể khôi phục.
-- Chạy được nhiều lần, không ảnh hưởng dữ liệu đang có.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.data_history (
  id BIGSERIAL PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  old_data JSONB NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_data_history_time ON public.data_history(changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_data_history_row ON public.data_history(table_name, row_id, changed_at DESC);

CREATE OR REPLACE FUNCTION public.pncons_log_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Bỏ qua lần lưu không đổi gì (chỉ khác updated_at) để bảng lịch sử không phình to
  IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) - 'updated_at' - 'pncons_touched_at') = (to_jsonb(NEW) - 'updated_at' - 'pncons_touched_at') THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.data_history(table_name, row_id, operation, old_data)
  VALUES (TG_TABLE_NAME, COALESCE(to_jsonb(OLD)->>'id', ''), TG_OP, to_jsonb(OLD));
  -- Thỉnh thoảng dọn bản ghi cũ hơn 90 ngày
  IF random() < 0.01 THEN
    DELETE FROM public.data_history WHERE changed_at < now() - interval '90 days';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['company_config', 'employees', 'seasonal_workers', 'team_workers', 'projects', 'payroll_records', 'salary_advances', 'attendance_records'])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_history ON public.%I;', tbl);
    EXECUTE format('CREATE TRIGGER trg_pncons_history AFTER UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pncons_log_history();', tbl);
  END LOOP;
END
$$;

-- Ứng dụng chỉ được ĐỌC lịch sử, không được sửa / xóa lịch sử
ALTER TABLE public.data_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read data history" ON public.data_history;
CREATE POLICY "Read data history" ON public.data_history FOR SELECT TO anon USING (true);
REVOKE INSERT, UPDATE, DELETE ON public.data_history FROM anon;

-- =====================================================================
-- TĂNG TỐC TẢI DỮ LIỆU: DẤU THỜI GIAN THAY ĐỔI THẬT (pncons_touched_at)
-- Mỗi khi 1 dòng thật sự thay đổi, cột pncons_touched_at được Supabase tự cập nhật.
-- Ứng dụng dùng cột này để CHỈ tải lại những dòng vừa đổi thay vì tải toàn bộ.
-- Chỉ THÊM cột + trigger, không xóa / sửa dữ liệu nào. Chạy lại nhiều lần không sao.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.pncons_touch_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'pncons_touched_at') = (to_jsonb(OLD) - 'pncons_touched_at') THEN
    NEW.pncons_touched_at := OLD.pncons_touched_at;   -- không đổi gì -> giữ nguyên dấu
  ELSE
    NEW.pncons_touched_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['employees', 'seasonal_workers', 'attendance_records'])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS pncons_touched_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();', tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_touch ON public.%I;', tbl);
    EXECUTE format('CREATE TRIGGER trg_pncons_touch BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pncons_touch_row();', tbl);
  END LOOP;
END
$$;

-- Để PostgREST nhận cột mới ngay
NOTIFY pgrst, 'reload schema';`;

    navigator.clipboard.writeText(sqlContent);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 3000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs no-print">
      <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="bg-[#09233b] text-white px-5 py-3.5 flex items-center justify-between border-b border-[#13375c]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400 shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base leading-tight">
                  Cấu Hình Kết Nối Supabase Cloud
                </h3>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                    healthResult?.connected
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                  }`}
                >
                  {healthResult?.connected ? 'Online Cloud' : 'Chưa kết nối'}
                </span>
              </div>
              <p className="text-xs text-sky-200 mt-0.5">
                Lưu trữ dữ liệu thời gian thực & Chuẩn bị biến môi trường cho Vercel
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-sm text-slate-700">
          {/* KẾT NỐI NHANH 1 BƯỚC TỪ LINK MÁY 2 HOẶC FILE BACKUP */}
          <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl space-y-2.5">
            <div className="font-bold text-amber-950 text-xs flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-amber-700 shrink-0" />
              <span>Kết nối nhanh 1 bước từ Tab / Máy đang có dữ liệu (Không cần tìm lại URL & Key):</span>
            </div>
            <p className="text-[11px] text-amber-900 leading-relaxed">
              Ở tab đang có dữ liệu (50 nhân sự): bấm <strong>Quản lý Supabase Cloud</strong> (góc dưới trái) &rarr; bấm{' '}
              <strong>Sao chép link Máy 2</strong>, rồi dán thẳng vào ô dưới đây:
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={quickPasteInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuickPasteInput(val);
                  const extracted = extractSupabaseCredentialsFromAnyText(val, keyInput);
                  if (extracted) {
                    setUrlInput(extracted.url);
                    setKeyInput(extracted.anonKey);
                  }
                }}
                placeholder="Dán 'Link Máy 2' (#sb_url=...) hoặc nội dung .env vào đây..."
                className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-amber-400 rounded-lg focus:ring-2 focus:ring-amber-500 focus:border-amber-500 transition"
              />
              <button
                type="button"
                onClick={() => handleSaveAndSyncNow(quickPasteInput)}
                disabled={isTesting || isSyncing || !quickPasteInput.trim()}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-black transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50 shrink-0"
              >
                {isTesting || isSyncing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Dán & Đồng Bộ Ngay</span>
              </button>
            </div>
          </div>

          {/* SAO LƯU / KHÔI PHỤC BẰNG FILE JSON TRỰC TIẾP */}
          <div className="p-3.5 bg-indigo-50/80 border border-indigo-200 rounded-xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-indigo-950 text-xs flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Chuyển / Sao lưu trực tiếp bằng File (.json) — Hoạt động cả khi chưa cấu hình Cloud</span>
                </div>
                <p className="text-[11px] text-indigo-800 mt-0.5">
                  Xuất toàn bộ Nhân viên, Thời vụ, Tổ đội, Bản Lương, Chấm Công & Dự Án ra 1 file rồi nhập sang máy/tab khác tức thì.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportBackupJson}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Xuất File Backup (.json)</span>
                </button>
                <label className="px-3 py-1.5 bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs">
                  <Upload className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Nhập File Backup (.json)</span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportBackupJson}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
            {backupFileMsg && (
              <div className="p-2.5 bg-white border border-indigo-300 text-indigo-950 rounded-lg text-xs font-semibold">
                {backupFileMsg}
              </div>
            )}
          </div>

          {/* SAO LƯU CLOUD & LỊCH SỬ THAY ĐỔI */}
          {isSupabaseConfigured() && (
            <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-emerald-950 text-xs flex items-center gap-1.5">
                    <DownloadCloud className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Sao lưu dữ liệu Cloud & Khôi phục từ lịch sử</span>
                  </div>
                  <p className="text-[11px] text-emerald-800 mt-0.5">
                    Tải nguyên bản toàn bộ dữ liệu đang lưu trên Supabase, hoặc khôi phục 1 dòng bị sửa / xóa nhầm (giữ 90 ngày).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isCloudBackupBusy}
                    onClick={handleDownloadCloudBackup}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải bản sao lưu Cloud (.json)</span>
                  </button>
                  <button
                    type="button"
                    disabled={isCloudBackupBusy}
                    onClick={() => handleLoadHistory()}
                    className="px-3 py-1.5 bg-white hover:bg-emerald-100 disabled:opacity-60 text-emerald-900 border border-emerald-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${isCloudBackupBusy ? 'animate-spin' : ''}`} />
                    <span>Xem lịch sử thay đổi</span>
                  </button>
                </div>
              </div>
              {cloudBackupMsg && (
                <div className="p-2.5 bg-white border border-emerald-300 text-emerald-950 rounded-lg text-xs font-semibold">
                  {cloudBackupMsg}
                </div>
              )}
              {historyEntries && historyEntries.length > 0 && (
                <div className="bg-white border border-emerald-200 rounded-lg">
                  <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-emerald-100">
                    <span className="text-[11px] font-bold text-emerald-900">
                      {historyEntries.length} thay đổi gần nhất (bản TRƯỚC khi sửa / xóa)
                    </span>
                    <label className="text-[11px] text-emerald-900 flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={historyOnlyDeletes}
                        onChange={(e) => {
                          setHistoryOnlyDeletes(e.target.checked);
                          void handleLoadHistory(e.target.checked);
                        }}
                      />
                      Chỉ dòng bị xóa
                    </label>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-emerald-50">
                    {historyEntries.map((h) => (
                      <div key={h.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">
                            <span className={h.operation === 'DELETE' ? 'text-red-600' : 'text-amber-600'}>
                              {h.operation === 'DELETE' ? 'Đã xóa' : 'Đã sửa'}
                            </span>{' '}
                            • {HISTORY_TABLE_LABELS[h.table_name] || h.table_name} • {describeHistoryRow(h)}
                          </div>
                          <div className="text-slate-500">{new Date(h.changed_at).toLocaleString('vi-VN')}</div>
                        </div>
                        <button
                          type="button"
                          disabled={restoringHistoryId !== null}
                          onClick={() => handleRestoreHistory(h)}
                          className="shrink-0 px-2 py-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-md font-bold cursor-pointer"
                        >
                          {restoringHistoryId === h.id ? 'Đang khôi phục...' : 'Khôi phục'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TÌM & KHÔI PHỤC NGÀY CÔNG BỊ MẤT */}
          {isSupabaseConfigured() && (
            <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-amber-950 text-xs flex items-center gap-1.5">
                    <RefreshCw className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Tìm ngày công bị mất & khôi phục</span>
                  </div>
                  <p className="text-[11px] text-amber-800 mt-0.5">
                    So sánh chấm công hiện tại với lịch sử đã lưu, liệt kê những ngày từng có công / tăng ca nhưng nay biến mất (quét cả tháng trước cho tuần vắt tháng).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={lostScanMonth}
                    onChange={(e) => setLostScanMonth(Number(e.target.value))}
                    className="px-2 py-1.5 border border-amber-300 rounded-lg text-xs bg-white"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        Tháng {m}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    value={lostScanYear}
                    onChange={(e) => setLostScanYear(Number(e.target.value) || lostScanYear)}
                    className="w-20 px-2 py-1.5 border border-amber-300 rounded-lg text-xs bg-white"
                  />
                  <button
                    type="button"
                    disabled={isLostBusy}
                    onClick={handleScanLostDays}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLostBusy ? 'animate-spin' : ''}`} />
                    <span>Tìm ngày công bị mất</span>
                  </button>
                </div>
              </div>
              {lostMsg && (
                <div className="p-2.5 bg-white border border-amber-300 text-amber-950 rounded-lg text-xs font-semibold">
                  {lostMsg}
                </div>
              )}
              {lostWorkers && lostWorkers.length > 0 && (
                <div className="bg-white border border-amber-200 rounded-lg">
                  <div className="max-h-72 overflow-y-auto divide-y divide-amber-50">
                    {lostWorkers.map((w) => (
                      <div key={`${w.workerCode}_${w.year}_${w.month}`} className="px-2.5 py-2 text-[11px]">
                        <div className="font-bold text-slate-800">
                          {w.workerName} ({w.workerCode}) • T{w.month}/{w.year} • hiện còn {w.currentWorkDays} công, {w.currentOtHours}h OT
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1">
                          {w.lostDays.map((d) => (
                            <label key={d.day} className="flex items-center gap-1 cursor-pointer text-slate-700">
                              <input
                                type="checkbox"
                                checked={Boolean(lostSelected[lostKey(w, d.day)])}
                                onChange={(e) =>
                                  setLostSelected((prev) => ({ ...prev, [lostKey(w, d.day)]: e.target.checked }))
                                }
                              />
                              <span>
                                {fmtLostDate(w, d.day)}: {d.workUnits > 0 ? `${d.workUnits} công` : '0 công'}
                                {d.otHours > 0 ? ` +${d.otHours}h OT` : ''}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end px-2.5 py-2 border-t border-amber-100">
                    <button
                      type="button"
                      disabled={isLostBusy}
                      onClick={handleRestoreLostDays}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-xs font-bold cursor-pointer"
                    >
                      Khôi phục các ngày đã chọn
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Form Nhập Thông Tin Kết Nối */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-emerald-600" />
                <span>Hoặc nhập thông tin dự án Supabase thủ công</span>
              </label>
              <a
                href="https://supabase.com/dashboard"
                target="_blank"
                rel="noreferrer"
                className="text-xs text-sky-700 hover:text-sky-900 font-semibold flex items-center gap-1"
              >
                <span>Mở Supabase Dashboard</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* 1. Supabase URL Input */}
            <div>
              <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-1">
                <Globe className="w-3.5 h-3.5 text-blue-600" />
                <span>1. Supabase Project URL (VITE_SUPABASE_URL)</span>
              </label>
              <input
                type="text"
                value={urlInput}
                onChange={(e) => {
                  const val = e.target.value;
                  const extracted = extractSupabaseCredentialsFromAnyText(val, keyInput);
                  if (extracted && (val.includes('sb_key=') || val.includes('supabase_key=') || val.includes('eyJ'))) {
                    setUrlInput(extracted.url);
                    setKeyInput(extracted.anonKey);
                  } else {
                    setUrlInput(val);
                  }
                }}
                placeholder="https://xfoanlqycihmoxyweyqr.supabase.co (hoặc dán luôn Link Máy 2 vào đây)"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition"
              />
              <p className="text-[11px] text-slate-600 mt-1">
                Lấy tại: Supabase &rarr; <strong>Project Settings</strong> &rarr; <strong>API</strong> &rarr; mục <strong>Project URL</strong>
              </p>
            </div>

            {/* 2. Supabase Anon Key Input */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <Key className="w-3.5 h-3.5 text-amber-600" />
                  <span>2. Supabase Anon Public Key (VITE_SUPABASE_ANON_KEY)</span>
                </label>
                <div className="flex items-center gap-2">
                  {keyInput && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(keyInput);
                        setCopiedAnonKey(true);
                        setTimeout(() => setCopiedAnonKey(false), 2500);
                      }}
                      className="text-[11px] font-semibold text-sky-700 hover:text-sky-900 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedAnonKey ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedAnonKey ? 'Đã copy Key' : 'Copy Key'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAnonKey((v) => !v)}
                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1 cursor-pointer"
                  >
                    {showAnonKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showAnonKey ? 'Ẩn Key' : 'Hiện Key'}</span>
                  </button>
                </div>
              </div>
              <input
                type={showAnonKey ? 'text' : 'password'}
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition"
              />
              <p className="text-[11px] text-slate-600 mt-1">
                Lấy tại: Supabase &rarr; <strong>Project Settings</strong> &rarr; <strong>API</strong> &rarr; mục <strong>Project API Keys (anon public)</strong>
              </p>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSaveAndSyncNow()}
                disabled={isTesting || isSyncing}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
              >
                {isTesting || isSyncing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>
                  {isSyncing
                    ? 'Đang đồng bộ dữ liệu...'
                    : isTesting
                    ? 'Đang kiểm tra...'
                    : 'Lưu & Đồng Bộ Ngay Lập Tức'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleRunCheck()}
                disabled={isTesting || !urlInput}
                className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`} />
                <span>Kiểm tra lại</span>
              </button>

              {isConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    const shareLink = getShareableConfigUrl();
                    if (shareLink) {
                      navigator.clipboard.writeText(shareLink);
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 4000);
                    }
                  }}
                  className="px-3 py-2 bg-sky-50 border border-sky-300 hover:bg-sky-100 text-sky-800 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                  title="Sao chép đường dẫn chứa cấu hình để dán và mở ngay trên Máy tính thứ 2 hoặc trình duyệt khác (không cần gõ lại URL & Anon Key)"
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-sky-600" />}
                  <span>{copiedLink ? 'Đã sao chép link Máy 2!' : 'Sao chép link Máy 2'}</span>
                </button>
              )}

              {isConfigured && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-3 py-2 text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded-lg text-xs font-semibold transition flex items-center gap-1 cursor-pointer ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hủy cấu hình</span>
                </button>
              )}
            </div>

            {saveSuccessMsg && (
              <div className="p-3 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-lg text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{saveSuccessMsg}</span>
              </div>
            )}
          </div>

          {/* Chi tiết tình trạng các bảng trên Supabase */}
          {healthResult && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-slate-500" />
                  <span>Trạng thái 8 bảng dữ liệu trên Supabase Cloud:</span>
                </span>
                <span className="text-[11px] font-bold text-slate-600">
                  {healthResult.connected ? '✅ Đã kết nối Supabase Cloud' : '⚠️ Cần kiểm tra'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {/* 1. company_config */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.company_config.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">1. company_config</span>
                    {healthResult.tables.company_config.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Cấu hình Cty Phúc Nguyên</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.company_config.exists
                      ? `Đang có: ${healthResult.tables.company_config.count} bản ghi`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 2. employees */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.employees.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">2. employees</span>
                    {healthResult.tables.employees.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Nhân viên chính thức</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.employees.exists
                      ? `Đang có: ${healthResult.tables.employees.count} nhân viên`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 3. seasonal_workers */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.seasonal_workers.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">3. seasonal_workers</span>
                    {healthResult.tables.seasonal_workers.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Nhân lực thời vụ</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.seasonal_workers.exists
                      ? `Đang có: ${healthResult.tables.seasonal_workers.count} thợ`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 4. team_workers */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.team_workers.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">4. team_workers</span>
                    {healthResult.tables.team_workers.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Nhân viên tổ đội</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.team_workers.exists
                      ? `Đang có: ${healthResult.tables.team_workers.count} tổ đội`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 5. projects */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.projects.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">5. projects</span>
                    {healthResult.tables.projects.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Danh sách dự án</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.projects.exists
                      ? `Đang có: ${healthResult.tables.projects.count} dự án`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 6. payroll_records */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.payroll_records.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">6. payroll_records</span>
                    {healthResult.tables.payroll_records.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Bảng lương đa chu kỳ</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.payroll_records.exists
                      ? `Đang có: ${healthResult.tables.payroll_records.count} dòng lương`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 7. salary_advances */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.salary_advances.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">7. salary_advances</span>
                    {healthResult.tables.salary_advances.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Bản lương tạm ứng</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.salary_advances.exists
                      ? `Đang có: ${healthResult.tables.salary_advances.count} phiếu ứng`
                      : 'Chưa có bảng'}
                  </div>
                </div>

                {/* 8. attendance_records */}
                <div
                  className={`p-2.5 rounded-lg border text-xs ${
                    healthResult.tables.attendance_records.exists
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50/70 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="truncate">8. attendance_records</span>
                    {healthResult.tables.attendance_records.exists ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500 font-medium">Bản chấm công chi tiết</div>
                  <div className="text-[11px] mt-1 font-semibold">
                    {healthResult.tables.attendance_records.exists
                      ? `Đang có: ${healthResult.tables.attendance_records.count} bản chấm công`
                      : 'Chưa có bảng'}
                  </div>
                </div>
              </div>

              {healthResult.missingTables.length > 0 && (
                <div className="p-2.5 bg-rose-50 border border-rose-300 text-rose-900 rounded-lg text-xs">
                  <strong>Chú ý:</strong> Dự án Supabase của bạn đang thiếu các bảng: [
                  <strong>{healthResult.missingTables.join(', ')}</strong>]. Bạn hãy bấm nút{' '}
                  <strong>"Copy toàn bộ mã SQL"</strong> ở bên dưới, sau đó mở SQL Editor trên Supabase dán vào và bấm <strong>Run</strong> để hoàn tất tạo bảng!
                </div>
              )}
            </div>
          )}

          {/* Khu vực Đồng Bộ Dữ Liệu Hai Chiều */}
          <div className="p-4 bg-sky-50 border border-sky-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-bold text-sky-950 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-sky-600" />
                <span>Đồng bộ dữ liệu hai chiều (Cloud & Local)</span>
              </div>
              {lastSynced && (
                <span className="text-[11px] text-sky-800 bg-sky-100 px-2 py-0.5 rounded font-medium">
                  Đồng bộ lần cuối: {lastSynced}
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                onClick={handlePushCurrentData}
                disabled={isSyncing || !healthResult?.connected || isDefaultMockSeasonalWorkerList(seasonalWorkers)}
                title={
                  isDefaultMockSeasonalWorkerList(seasonalWorkers)
                    ? 'Đã khóa nút đẩy để tránh ghi đè 12 công nhân mẫu lên dữ liệu thật trên Cloud'
                    : undefined
                }
                className="px-4 py-2.5 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
              >
                <UploadCloud className="w-4 h-4" />
                <span>
                  Đẩy dữ liệu hiện tại lên Supabase (Toàn bộ 8 bảng: NV, Thời vụ, Tổ đội, Dự án, Lương, Tạm ứng, Chấm công)
                </span>
              </button>

              <button
                onClick={handleLoadFromCloud}
                disabled={isSyncing || !healthResult?.connected}
                className="px-3.5 py-2.5 bg-white border border-sky-300 text-sky-800 hover:bg-sky-100 rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50"
              >
                <DownloadCloud className="w-4 h-4" />
                <span>Tải dữ liệu từ Supabase về máy</span>
              </button>

              <button
                type="button"
                onClick={handleRecoverFromHistory}
                disabled={isSyncing || !healthResult?.connected}
                className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>Khôi phục công nhân từ Lịch sử Bảng Lương &amp; Chấm Công</span>
              </button>
            </div>

            {/* Báo cáo kết quả đồng bộ chi tiết */}
            {syncReport && (
              <div className="mt-3 p-3 bg-white border border-sky-300 rounded-lg text-xs space-y-1.5">
                <div className="font-bold text-sky-900 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Kết quả đồng bộ lúc {syncReport.timestamp}:</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1 text-slate-700 text-[11px] pt-1">
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>1. Thông tin Cty Phúc Nguyên:</span>
                    <strong>{syncReport.companyConfig.ok ? '✅ Thành công' : `❌ ${syncReport.companyConfig.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>2. Nhân viên chính thức:</span>
                    <strong>{syncReport.employees.ok ? `✅ Thành công (${syncReport.employees.count} NV)` : `❌ ${syncReport.employees.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>3. Nhân lực thời vụ:</span>
                    <strong>{syncReport.seasonalWorkers.ok ? `✅ Thành công (${syncReport.seasonalWorkers.count} thợ)` : `❌ ${syncReport.seasonalWorkers.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>4. Nhân viên tổ đội:</span>
                    <strong>{syncReport.teamWorkers?.ok ? `✅ Thành công (${syncReport.teamWorkers.count} tổ)` : `❌ ${syncReport.teamWorkers?.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>5. Danh sách dự án:</span>
                    <strong>{syncReport.projects?.ok ? `✅ Thành công (${syncReport.projects.count} DA)` : `❌ ${syncReport.projects?.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>6. Bản lương 4 chu kỳ:</span>
                    <strong>{syncReport.payrollRecords?.ok ? `✅ Thành công (${syncReport.payrollRecords.count} dòng)` : `❌ ${syncReport.payrollRecords?.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>7. Bản lương tạm ứng:</span>
                    <strong>{syncReport.salaryAdvances?.ok ? `✅ Thành công (${syncReport.salaryAdvances.count} phiếu)` : `❌ ${syncReport.salaryAdvances?.error}`}</strong>
                  </div>
                  <div className="flex items-center justify-between border-b border-slate-100 py-0.5">
                    <span>8. Bản chấm công chi tiết:</span>
                    <strong>{syncReport.attendanceRecords?.ok ? `✅ Thành công (${syncReport.attendanceRecords.count} bảng)` : `❌ ${syncReport.attendanceRecords?.error}`}</strong>
                  </div>
                </div>
              </div>
            )}

            {loadStatus && (
              <div className="p-2.5 bg-white border border-sky-200 rounded text-xs text-sky-900 font-semibold">
                {loadStatus}
              </div>
            )}
          </div>

          {/* Copy SQL Schema Box */}
          <div className="p-4 rounded-xl bg-slate-900 text-white space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                <FileCode className="w-4 h-4" />
                <span>Mã SQL Tạo Bảng & Phân Quyền (Chạy trên Supabase)</span>
              </div>
              <button
                type="button"
                onClick={copySqlSchema}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
              >
                {copiedSql ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Đã Copy Toàn Bộ Mã SQL!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy toàn bộ mã SQL</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Nếu bảng chưa tạo hoặc có lỗi phân quyền: Bấm nút <strong>"Copy toàn bộ mã SQL"</strong> ở trên &rarr; Mở Supabase &rarr; Chọn <strong>SQL Editor</strong> &rarr; Dán vào và bấm <strong>Run</strong>. Toàn bộ 3 bảng sẽ được tạo chỉ trong 2 giây!
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <div className="text-xs text-slate-600">
            Trạng thái hiện tại:{' '}
            <strong className={healthResult?.connected ? 'text-emerald-700' : 'text-slate-700'}>
              {healthResult?.connected
                ? 'Đã kết nối Supabase Cloud (Online)'
                : 'Chạy Offline / LocalStorage'}
            </strong>
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
