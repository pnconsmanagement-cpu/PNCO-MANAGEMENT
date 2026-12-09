import type { SeasonalWorker, TeamPaymentVoucher } from '../types';
import {
  correctedTeamVoucherDate,
  getTeamHistoryPeriodKey,
  listMisplacedTeamVoucherFixes,
  relocateMisplacedTeamVouchers,
} from '../data/mockSeasonalWorkers';

/**
 * Phiếu lương Tổ Đội đang nằm sai tháng trong dữ liệu đã lưu (có tháng gốc khác, hoặc là bản chép của một kỳ
 * đã có ở tháng trước). Màn hình đã tự hiển thị đúng tháng; nút sửa dùng để ghi bản đã sửa lên Cloud.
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
  const key = getTeamHistoryPeriodKey(year, month);
  const result: MisplacedTeamVoucher[] = [];
  workers.forEach((w) => {
    listMisplacedTeamVoucherFixes(w.periodRecords)
      .filter((f) => f.fromKey === key)
      .forEach((f) => {
        const targetYear = Number(f.toKey.slice(0, 4));
        const targetMonth = Number(f.toKey.slice(5, 7));
        result.push({
          worker: w,
          voucher: f.voucher,
          targetMonth,
          targetYear,
          action: f.action,
          correctedPaymentDate: correctedTeamVoucherDate(f.voucher, targetYear, targetMonth),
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
