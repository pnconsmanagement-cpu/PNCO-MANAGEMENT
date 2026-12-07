/**
 * Chuẩn hóa chuỗi để tìm kiếm tiếng Việt:
 * bỏ dấu, đổi "đ/Đ" -> "d", không phân biệt hoa thường.
 * VD: "BÚA" -> "bua", "Đỗ Văn Đạt" -> "do van dat".
 * Chỉ dùng cho việc lọc hiển thị, không dùng để ghi dữ liệu.
 */
export function normalizeSearchText(value?: string | number | null): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

/** true nếu `text` chứa `query` (không dấu, không phân biệt hoa thường). */
export function searchIncludes(text?: string | number | null, query?: string | number | null): boolean {
  const q = normalizeSearchText(query);
  if (!q) return true;
  return normalizeSearchText(text).includes(q);
}
