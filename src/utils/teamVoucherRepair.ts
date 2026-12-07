import type { SeasonalWorker, TeamPaymentVoucher } from '../types';
import {
  buildTeamPeriodRecordFromVouchers,
  getPayrollPeriods,
  getTeamWorkerVouchersForMonth,
} from '../data/mockSeasonalWorkers';

/**
 * Phát hiện các phiếu lương Tổ Đội bị chức năng "khôi phục từ lịch sử Supabase" (bản cũ) dồn nhầm sang tháng đang xem.
 * Dấu hiệu chắc chắn: id phiếu là id dòng payroll_records dạng "PR-TEAMKL-<tháng>_<năm>-..." nhưng lại nằm trong kho tháng khác.
 */
export interface MisplacedTeamVoucher {
  worker: SeasonalWorker;
  voucher: TeamPaymentVoucher;
  targetMonth: number;
  targetYear: number;
  /** MOVE: tháng gốc chưa có phiếu này -> chuyển về. DUPLICATE: tháng gốc đã có -> chỉ bỏ bản sao ở tháng đang xem. */
  action: 'MOVE' | 'DUPLICATE';
  correctedPaymentDate: string;
}

const parseVoucherSourceMonth = (id: string): { month: number; year: number } | null => {
  const m = String(id || '').match(/^PR-TEAMKL-(\d{1,2})_(\d{4})-/);
  if (!m) return null;
  const month = Number(m[1]);
  const year = Number(m[2]);
  if (!(month >= 1 && month <= 12) || !(year >= 2000)) return null;
  return { month, year };
};

const isSameVoucher = (a: TeamPaymentVoucher, b: TeamPaymentVoucher): boolean => {
  if (a.id && b.id && a.id === b.id) return true;
  const codeA = String(a.batchCode || '').replace(/\s+/g, '').toUpperCase();
  const codeB = String(b.batchCode || '').replace(/\s+/g, '').toUpperCase();
  return (
    Boolean(codeA) &&
    codeA === codeB &&
    Number(a.netSalary || 0) === Number(b.netSalary || 0) &&
    Number(a.salaryByDays || 0) === Number(b.salaryByDays || 0)
  );
};

export function findMisplacedTeamVouchers(
  workers: SeasonalWorker[],
  month: number,
  year: number
): MisplacedTeamVoucher[] {
  const result: MisplacedTeamVoucher[] = [];
  workers.forEach((w) => {
    const vouchers = getTeamWorkerVouchersForMonth(w, month, year);
    vouchers.forEach((v) => {
      const src = parseVoucherSourceMonth(v.id);
      if (!src) return;
      if (src.month === month && src.year === year) return;
      const targetExisting = getTeamWorkerVouchersForMonth(w, src.month, src.year);
      const dup = targetExisting.some((tv) => isSameVoucher(tv, v));
      const mm = String(src.month).padStart(2, '0');
      const fromNotes = (String(v.notes || '').match(/Ngày chi:\s*(\d{4}-\d{2}-\d{2})/) || [])[1];
      const currentDateInTarget = String(v.paymentDate || '').startsWith(`${src.year}-${mm}-`);
      result.push({
        worker: w,
        voucher: v,
        targetMonth: src.month,
        targetYear: src.year,
        action: dup ? 'DUPLICATE' : 'MOVE',
        correctedPaymentDate: fromNotes || (currentDateInTarget ? v.paymentDate : `${src.year}-${mm}-28`),
      });
    });
  });
  return result;
}

/**
 * Trả các phiếu bị dồn nhầm về đúng tháng gốc. Không xóa phiếu thật nào:
 * - MOVE: thêm phiếu vào tháng gốc (giữ nguyên id, số tiền) rồi bỏ khỏi tháng đang xem.
 * - DUPLICATE: tháng gốc đã có phiếu giống hệt -> chỉ bỏ bản sao ở tháng đang xem.
 * Trả về danh sách công nhân đã cập nhật để lưu.
 */
export function applyMisplacedTeamVoucherFix(
  items: MisplacedTeamVoucher[],
  month: number,
  year: number
): SeasonalWorker[] {
  const byWorker = new Map<SeasonalWorker, MisplacedTeamVoucher[]>();
  items.forEach((it) => {
    const list = byWorker.get(it.worker) || [];
    list.push(it);
    byWorker.set(it.worker, list);
  });

  const updated: SeasonalWorker[] = [];
  byWorker.forEach((list, originalWorker) => {
    const preservedCycle = originalWorker.payrollCycleType || 'TEAM';
    let w: SeasonalWorker = { ...originalWorker };

    // 1. Thêm phiếu vào từng tháng gốc
    const byTarget = new Map<string, MisplacedTeamVoucher[]>();
    list
      .filter((it) => it.action === 'MOVE')
      .forEach((it) => {
        const k = `${it.targetYear}-${it.targetMonth}`;
        byTarget.set(k, [...(byTarget.get(k) || []), it]);
      });
    byTarget.forEach((targetItems) => {
      const { targetMonth, targetYear } = targetItems[0];
      const existing = getTeamWorkerVouchersForMonth(w, targetMonth, targetYear);
      const additions = targetItems
        .map((it) => ({ ...it.voucher, paymentDate: it.correctedPaymentDate }))
        .filter((nv) => !existing.some((ev) => isSameVoucher(ev, nv)));
      if (additions.length === 0) return;
      const period = getPayrollPeriods(targetYear, targetMonth, 'TEAM')[0];
      w = {
        ...buildTeamPeriodRecordFromVouchers(
          { ...w, payrollCycleType: preservedCycle },
          period,
          [...existing, ...additions]
        ),
        payrollCycleType: preservedCycle,
      };
    });

    // 2. Bỏ các phiếu đã xử lý khỏi tháng đang xem
    const removeIds = new Set(list.map((it) => it.voucher.id));
    const remaining = getTeamWorkerVouchersForMonth(w, month, year).filter((v) => !removeIds.has(v.id));
    const curPeriod = getPayrollPeriods(year, month, 'TEAM')[0];
    w = {
      ...buildTeamPeriodRecordFromVouchers({ ...w, payrollCycleType: preservedCycle }, curPeriod, remaining),
      payrollCycleType: preservedCycle,
      updatedAt: Date.now(),
    };
    updated.push(w);
  });
  return updated;
}
