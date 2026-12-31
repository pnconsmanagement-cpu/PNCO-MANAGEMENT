/**
 * Tìm kiếm tiếng Việt, chỉ dùng cho việc lọc hiển thị (không ghi dữ liệu).
 *
 * - Không phân biệt hoa thường.
 * - Chữ gõ KHÔNG dấu khớp với mọi dạng có dấu: "bua" ra "BÚA", "dat" ra "Đạt".
 * - Chữ gõ CÓ dấu thì phải khớp đúng dấu: "Thọ" ra "THỌ" nhưng không ra "Thợ".
 *   Gõ lẫn có dấu và không dấu cũng được ("nguyen văn" ra "Nguyễn Văn").
 */

/** Bỏ dấu một ký tự (đã viết thường): "ọ" -> "o", "đ" -> "d". */
function baseChar(ch: string): string {
  if (ch === 'đ') return 'd';
  return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function prepare(value?: string | number | null): string {
  if (value === null || value === undefined) return '';
  return String(value).normalize('NFC').toLowerCase().trim();
}

/** Chuỗi bỏ dấu, viết thường: "Đỗ Văn Đạt" -> "do van dat". */
export function normalizeSearchText(value?: string | number | null): string {
  return prepare(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function charMatches(queryCh: string, textCh: string): boolean {
  if (queryCh === textCh) return true;
  const qb = baseChar(queryCh);
  // Ký tự gõ có dấu thì phải đúng dấu; không dấu thì khớp mọi dấu.
  if (qb !== queryCh) return false;
  return baseChar(textCh) === queryCh;
}

/** true nếu `text` chứa `query` theo quy tắc ở đầu file. */
export function searchIncludes(text?: string | number | null, query?: string | number | null): boolean {
  const q = Array.from(prepare(query));
  if (q.length === 0) return true;
  const t = Array.from(prepare(text));
  outer: for (let i = 0; i + q.length <= t.length; i++) {
    for (let j = 0; j < q.length; j++) {
      if (!charMatches(q[j], t[i + j])) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Tìm giữ nguyên dấu (chỉ bỏ phân biệt hoa thường), như cách tìm cũ.
 * Dùng cho các cột phụ như nghề, chức danh, dự án, lý do: nếu bỏ dấu ở đây
 * thì gõ "tho" (tìm tên Thọ) sẽ ra cả mọi người có nghề "Thợ ...".
 */
export function searchIncludesExact(text?: string | number | null, query?: string | number | null): boolean {
  const q = prepare(query);
  if (!q) return true;
  return prepare(text).includes(q);
}
