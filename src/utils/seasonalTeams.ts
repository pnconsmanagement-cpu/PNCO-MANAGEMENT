// Phân loại nghề nghiệp & danh sách Tổ Đội cho Nhân Viên Thời Vụ

/** 4 nhóm nghề chuẩn của công nhân thời vụ (lưu vào trường `trade`). */
export const SEASONAL_TRADE_CATEGORIES = ['Thợ Cơ Khí', 'Phụ Cơ Khí', 'Thợ Điện', 'Phụ Điện'] as const;

/** Bậc thợ đi kèm từng nhóm nghề: "Thợ ..." = Thợ chính, "Phụ ..." = Thợ phụ. */
export const skillLevelForTradeCategory = (trade: string): string | null => {
  if (!SEASONAL_TRADE_CATEGORIES.includes(trade as any)) return null;
  return trade.startsWith('Phụ') ? 'Thợ phụ' : 'Thợ chính';
};

export const isStandardTradeCategory = (trade?: string): boolean =>
  !!trade && SEASONAL_TRADE_CATEGORIES.includes(trade as any);

/** Danh sách tổ đội mặc định khi chưa tự đặt tên. */
export const DEFAULT_SEASONAL_TEAM_NAMES = ['Tổ đội 1', 'Tổ đội 2', 'Tổ đội 3', 'Tổ đội 4', 'Tổ đội 5'];

/** Danh sách tổ đội đang dùng (lưu trong cấu hình công ty để mọi máy đều thấy). */
export const getSeasonalTeamNames = (config?: { seasonalTeamNames?: string[] } | null): string[] => {
  const list = config?.seasonalTeamNames;
  if (!Array.isArray(list)) return DEFAULT_SEASONAL_TEAM_NAMES;
  const seen = new Set<string>();
  const out: string[] = [];
  list.forEach((n) => {
    const name = String(n || '').trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  });
  return out;
};
