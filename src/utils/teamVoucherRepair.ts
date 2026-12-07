import type { SeasonalWorker, TeamPaymentVoucher } from '../types';
import {
  correctedTeamVoucherDate,
  countMisplacedTeamVouchersInMonth,
  getTeamVoucherSourceMonth,
  isSameTeamVoucher,
  relocateMisplacedTeamVouchers,
} from '../data/mockSeasonalWorkers';

/**
 * Phiếu lương Tổ Đội đang nằm sai tháng trong dữ liệu đã lưu (id "PR-TEAMKL-<tháng>_<năm>-..." khác tháng đang xem).
 * Màn hình đã tự hiển thị đúng tháng; nút sửa dùng để ghi bản đã sửa lên Cloud.
 */
export interface MisplacedTeamVoucher {
  worker: SeasonalWorker;
  voucher: TeamPaymentVoucher;
  targetMonth: number;
  targetYear: number;
  action: 'MOVE' | 'DUPLICATE';
  correctedPaymentDate: string;
}

export function findMisplacedTeamVouchers(
  workers: SeasonalWorker[],
  month: number,
  year: number
): MisplacedTeamVoucher[] {
  const result: MisplacedTeamVoucher[] = [];
  workers.forEach((w) => {
    countMisplacedTeamVouchersInMonth(w, month, year).forEach((v) => {
      const src = getTeamVoucherSourceMonth(v.id)!;
      const rawTarget = w.periodRecords?.[`${src.year}-${String(src.month).padStart(2, '0')}_TEAM`];
      const rawTargetVouchers = Array.isArray(rawTarget?.teamVouchers) ? rawTarget!.teamVouchers : [];
      result.push({
        worker: w,
        voucher: v,
        targetMonth: src.month,
        targetYear: src.year,
        action: rawTargetVouchers.some((tv) => isSameTeamVoucher(tv, v)) ? 'DUPLICATE' : 'MOVE',
        correctedPaymentDate: correctedTeamVoucherDate(v, src.year, src.month),
      });
    });
  });
  return result;
}

/** Trả các phiếu về đúng tháng gốc trong dữ liệu đã lưu. Không xóa phiếu thật nào. */
export function applyMisplacedTeamVoucherFix(items: MisplacedTeamVoucher[]): SeasonalWorker[] {
  const seen = new Set<SeasonalWorker>();
  const updated: SeasonalWorker[] = [];
  items.forEach((it) => {
    if (seen.has(it.worker)) return;
    seen.add(it.worker);
    updated.push({
      ...it.worker,
      periodRecords: relocateMisplacedTeamVouchers(it.worker.periodRecords),
      updatedAt: Date.now(),
    });
  });
  return updated;
}
