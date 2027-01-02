/**
 * Lưu ảnh CCCD / giấy tờ nhân sự vào Google Drive (Vercel Function /api/hr-drive; server.ts dùng lại khi chạy trên máy).
 * Để hết trong 1 file: Vercel chạy file .ts dạng ESM, import file khác không có đuôi sẽ lỗi.
 *
 * Trình duyệt gửi file (đã nén) lên đây, máy chủ ký "vé" HMAC rồi chuyển file cho script Google (Apps Script)
 * của công ty. Script lưu vào: <thư mục Hồ Sơ Nhân Sự> / "<STT>. <HỌ TÊN IN HOA>" / <file>
 * (vd "1. TRẦN ANH MINH" cho PNC0001, "TV01. NGUYỄN VĂN A" cho thời vụ PNC-TV01).
 * Supabase không chứa ảnh, chỉ giữ link Drive. Khóa bí mật chỉ nằm trên máy chủ (biến môi trường Vercel).
 *
 * Biến môi trường:
 *   GOOGLE_DRIVE_SCRIPT_URL     URL ứng dụng web của script (có thể dùng chung script với app Mua Hàng)
 *   GOOGLE_DRIVE_SCRIPT_SECRET  chuỗi bí mật giống trong script
 *
 * Link thư mục Hồ Sơ Nhân Sự: đặt ngay trong app (trang Cài đặt → Lưu hồ sơ nhân sự trên Google Drive, bảng hr_settings).
 * Nếu máy chủ có biến VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY thì đọc thẳng từ bảng đó (không tin link trình duyệt gửi).
 *   GOOGLE_DRIVE_HR_FOLDER      (không bắt buộc) đặt link thư mục ở đây thì dùng link này, bỏ qua cài đặt trong app
 */
import { createHmac } from 'node:crypto';

const MAX_BYTES = 3 * 1024 * 1024; // Vercel giới hạn ~4.5 MB / lần gửi; base64 làm file to thêm 1/3

const env = () => ({
  url: (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim(),
  secret: (process.env.GOOGLE_DRIVE_SCRIPT_SECRET || '').trim(),
  folder: folderId(process.env.GOOGLE_DRIVE_HR_FOLDER || ''),
});

/** ID thư mục Drive từ link drive.google.com/drive/folders/<id> hoặc chính ID */
export function folderId(v: string): string {
  const t = v.trim();
  const m = t.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || t.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(t) ? t : '';
}

/** Bỏ ký tự không hợp lệ trong tên thư mục / file, giữ dấu tiếng Việt cho dễ đọc */
const cleanName = (s: string, max = 120) =>
  String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * Script Google ký lại chuỗi "thư mục|thư mục con|hạn" bằng Utilities.computeHmacSha256Signature(chuỗi, khóa)
 * KHÔNG ghi bảng mã: chữ có dấu (tên thư mục "2. TRẦN ANH MINH") có thể bị Google đổi thành "?" trước khi ký,
 * nên chữ ký khác với bản ký UTF-8 ở đây ("Vé không hợp lệ"). App Mua Hàng không gặp vì số đơn không có dấu.
 * Cách xử lý không cần sửa script: thử lần lượt các cách mã hóa, nhớ cách nào script chấp nhận.
 */
type SignMode = 'utf8' | 'ascii' | 'latin1';
const SIGN_MODES: SignMode[] = ['utf8', 'ascii', 'latin1'];
let preferredSignMode: SignMode | null = null;

function signBytes(text: string, mode: SignMode): Buffer {
  if (mode === 'utf8') return Buffer.from(text, 'utf8');
  const limit = mode === 'ascii' ? 0x80 : 0x100;
  // như Java String.getBytes(charset): ký tự không có trong bảng mã -> '?'
  return Buffer.from(Array.from(text, (ch) => (ch.codePointAt(0)! < limit ? ch.codePointAt(0)! : 0x3f)));
}

export function signTicket(secret: string, text: string, mode: SignMode = 'utf8'): string {
  return createHmac('sha256', secret).update(signBytes(text, mode)).digest('hex');
}

const isBadTicket = (loi?: string) => /vé không hợp lệ|ve khong hop le|invalid/i.test(String(loi || ''));

async function callScript(url: string, body: Record<string, unknown>): Promise<{ ok?: boolean; url?: string; id?: string; loi?: string; mime?: string; data?: string }> {
  let r: Response;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
    });
  } catch (e: any) {
    return { ok: false, loi: `Không gọi được script Google: ${e?.message || e}` };
  }
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    if (/accounts\.google\.com|ServiceLogin|signin/i.test(r.url + text)) {
      return { ok: false, loi: 'Script Google đòi đăng nhập: khi Triển khai phải chọn "Bất kỳ ai" (Anyone), rồi triển khai lại.' };
    }
    if (/authoriz|cấp quyền|permission/i.test(text)) {
      return { ok: false, loi: 'Script Google chưa được cấp quyền Drive: mở script, bấm Chạy (Run) hàm doGet 1 lần để cấp quyền.' };
    }
    return { ok: false, loi: `Script Google trả lỗi (HTTP ${r.status}). Kiểm tra lại URL script và cách triển khai.` };
  }
}

/** Kiểm tra người này có thật trong danh sách nhân sự (khi máy chủ có biến Supabase), tránh bị tạo thư mục rác */
async function personExists(type: string, id: string): Promise<boolean | null> {
  const base = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!base || !key) return null; // không có biến: bỏ qua bước này
  const table = type === 'SEASONAL' ? 'seasonal_workers' : 'employees';
  try {
    const r = await fetch(`${base}/rest/v1/${table}?select=id&id=eq.${encodeURIComponent(id)}&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return null;
  }
}

export type HrDriveResponse = { status: number; body: Record<string, unknown> };

const supabaseEnv = () => ({
  base: (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  key: (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim(),
});

/** Link thư mục đặt trong app (bảng hr_settings). null = máy chủ không đọc được Supabase */
async function folderFromSettings(): Promise<string | null> {
  const { base, key } = supabaseEnv();
  if (!base || !key) return null;
  try {
    const r = await fetch(`${base}/rest/v1/hr_settings?select=value&key=eq.drive_folder&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) && rows[0] ? folderId(String(rows[0].value || '')) : '';
  } catch {
    return null;
  }
}

/** Thư mục gốc: biến Vercel > cài đặt trong app đọc từ Supabase > link trình duyệt gửi kèm (máy chủ không có Supabase) */
async function resolveFolder(fromClient: unknown): Promise<string> {
  const { folder } = env();
  if (folder) return folder;
  const s = await folderFromSettings();
  if (s !== null) return s || folderId(String(fromClient || ''));
  return folderId(String(fromClient || ''));
}

/** "1. TRẦN ANH MINH" (PNC0001), "TV01. NGUYỄN VĂN A" (thời vụ PNC-TV01). Mã không có số thì dùng nguyên mã */
export function personFolderName(type: string, code: string, name: string): string {
  const c = cleanName(code, 40);
  const n = cleanName(String(name || '').normalize('NFC').toLocaleUpperCase('vi-VN'), 80);
  const m = c.match(/(\d+)\s*$/);
  const stt = m ? (type === 'SEASONAL' ? `TV${m[1]}` : String(parseInt(m[1], 10))) : c;
  return cleanName(n ? `${stt}. ${n}` : stt, 120);
}

/** GET: đã cài Drive chưa (fixedFolder = link thư mục đang khóa bằng biến Vercel) */
export function hrDriveStatus(): HrDriveResponse {
  const { url, secret, folder } = env();
  return { status: 200, body: { enabled: Boolean(url && secret), hasFolder: Boolean(folder), fixedFolder: folder || '' } };
}

/** POST: nhận 1 file (base64) và lưu vào thư mục của nhân sự */
export async function hrDriveUpload(b: any): Promise<HrDriveResponse> {
  const { url, secret } = env();
  if (!url || !secret) return { status: 200, body: { ok: false, loi: 'Chưa cài script Google Drive (biến GOOGLE_DRIVE_SCRIPT_URL / SECRET trên Vercel).' } };
  const folder = await resolveFolder(b?.folder);
  if (!folder) return { status: 200, body: { ok: false, loi: 'Chưa đặt link thư mục lưu hồ sơ: vào trang Cài đặt → mục Lưu hồ sơ nhân sự trên Google Drive, dán link thư mục Google Drive rồi bấm Lưu cài đặt.' } };

  const type = b?.personType === 'SEASONAL' ? 'SEASONAL' : b?.personType === 'PERMANENT' ? 'PERMANENT' : '';
  const personId = String(b?.personId || '').trim();
  const code = cleanName(b?.personCode || '', 40);
  const name = cleanName(b?.personName || '', 80);
  const data = typeof b?.data === 'string' ? b.data : '';
  if (!type || !personId || !code || !data) return { status: 400, body: { ok: false, loi: 'Thiếu thông tin nhân sự hoặc file.' } };

  const mime = String(b?.mime || 'application/octet-stream');
  if (!/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(mime)) {
    return { status: 400, body: { ok: false, loi: 'Chỉ nhận ảnh (JPG, PNG, WEBP, HEIC) hoặc PDF.' } };
  }
  const bytes = Math.floor((data.length * 3) / 4);
  if (bytes > MAX_BYTES) return { status: 413, body: { ok: false, loi: 'File lớn hơn 3 MB. Hãy tải thẳng lên thư mục Drive của nhân viên rồi dán link.' } };

  const exists = await personExists(type, personId);
  if (exists === false) return { status: 403, body: { ok: false, loi: 'Không tìm thấy nhân sự này trên Cloud.' } };

  const subFolder = personFolderName(type, code, name);
  const fileName = cleanName(b?.fileName || 'file', 150);
  const han = Date.now() + 10 * 60 * 1000;
  const signed = `${folder}|${subFolder}|${han}`;
  // Tên thư mục chỉ có chữ không dấu thì mọi cách mã hóa cho cùng 1 chữ ký: gửi 1 lần là đủ
  const modes = /^[\x00-\x7f]*$/.test(signed)
    ? (['utf8'] as SignMode[])
    : [...(preferredSignMode ? [preferredSignMode] : []), ...SIGN_MODES.filter((m) => m !== preferredSignMode)];
  let kq: Awaited<ReturnType<typeof callScript>> = {};
  for (const mode of modes) {
    kq = await callScript(url, { ve: signTicket(secret, signed, mode), han, thuMuc: folder, thuMucCon: subFolder, ten: fileName, mime, data });
    if (!isBadTicket(kq.loi)) {
      if (kq.ok && modes.length > 1) preferredSignMode = mode;
      break;
    }
  }
  if (isBadTicket(kq.loi)) {
    return {
      status: 200,
      body: {
        ok: false,
        loi: 'Script Google báo vé không hợp lệ: chuỗi bí mật GOOGLE_DRIVE_SCRIPT_SECRET trên Vercel khác KHOA_BI_MAT trong script (kiểm tra thừa dấu cách / xuống dòng, rồi Redeploy).',
      },
    };
  }
  if (!kq.ok || !kq.url) return { status: 200, body: { ok: false, loi: kq.loi || 'Script Google không trả link file.' } };
  return { status: 200, body: { ok: true, fileId: kq.id || '', url: kq.url, folder: subFolder } };
}

// ---------------------------------------------------------------------
// XEM CCCD TRÊN LINK CHẤM CÔNG
// Link chấm công mở thẳng không cần mật khẩu, nên phải nhập đúng số CCCD của chính người đó thì máy chủ mới trả ảnh.
// Máy chủ tự tra file theo mã nhân viên, không nhận mã file Drive từ trình duyệt.
// ---------------------------------------------------------------------
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

const MAX_WRONG = 5;
const LOCK_MS = 10 * 60 * 1000;
const wrongTries = new Map<string, { count: number; until: number }>();

async function readRows(path: string): Promise<any[]> {
  const { base, key } = supabaseEnv();
  const r = await fetch(`${base}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`Supabase HTTP ${r.status}`);
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

/** POST action=xemCccd: không có side thì trả thông tin CCCD, có side (FRONT / BACK) thì trả ảnh mặt đó */
export async function hrCccdView(b: any): Promise<HrDriveResponse> {
  const fail = (status: number, ma: string, loi: string): HrDriveResponse => ({ status, body: { ok: false, ma, loi } });
  const type = b?.personType === 'SEASONAL' ? 'SEASONAL' : b?.personType === 'PERMANENT' ? 'PERMANENT' : '';
  const code = String(b?.personCode || '').trim();
  const entered = digits(b?.cccd);
  const side = b?.side === 'FRONT' || b?.side === 'BACK' ? b.side : '';
  if (!type || !code) return fail(400, 'THIEU', 'Thiếu thông tin nhân sự.');

  const { base, key } = supabaseEnv();
  if (!base || !key) return fail(200, 'CHUA_CAI', 'Máy chủ chưa kết nối dữ liệu nên chưa xem được CCCD. Hãy báo Quản lý.');

  const tryKey = `${type}:${code}`;
  const tries = wrongTries.get(tryKey);
  if (tries && tries.until <= Date.now()) wrongTries.delete(tryKey);
  else if (tries && tries.count >= MAX_WRONG) return fail(429, 'KHOA', 'Nhập sai nhiều lần. Hãy thử lại sau 10 phút.');

  try {
    const people = await readRows(`${type === 'SEASONAL' ? 'seasonal_workers' : 'employees'}?select=*&code=eq.${encodeURIComponent(code)}`);
    if (people.length === 0) return fail(404, 'KHONG_CO', 'Không tìm thấy nhân viên này.');
    const ids = people.map((p) => `"${String(p.id).replace(/["\\]/g, '')}"`).join(',');
    const docs = await readRows(
      `hr_documents?select=id,person_id,doc_number,issue_date,expiry_date&person_type=eq.${type}&person_id=in.(${encodeURIComponent(ids)})` +
        `&doc_type=eq.CCCD&is_deleted=eq.false&replaced_by=is.null&order=created_at.desc`
    );
    const numbersOf = (p: any) =>
      [
        (type === 'SEASONAL' ? p.worker_data : p.employee_data)?.idCard,
        p.id_card,
        ...docs.filter((d) => String(d.person_id) === String(p.id)).map((d) => d.doc_number),
      ]
        .map(digits)
        .filter((n) => n.length >= 9);
    if (!people.some((p) => numbersOf(p).length > 0)) {
      return fail(200, 'CHUA_CO_SO', 'Hệ thống chưa có số CCCD của bạn nên chưa xem được hình. Hãy báo Quản lý nhập số CCCD.');
    }
    const person = people.find((p) => numbersOf(p).includes(entered));
    if (!person) {
      wrongTries.set(tryKey, { count: (wrongTries.get(tryKey)?.count || 0) + 1, until: Date.now() + LOCK_MS });
      return fail(403, 'SAI_SO', 'Số CCCD không đúng. Hãy kiểm tra lại.');
    }
    wrongTries.delete(tryKey);

    const mine = docs.filter((d) => String(d.person_id) === String(person.id));
    if (!side) {
      return {
        status: 200,
        body: { ok: true, number: entered, issueDate: mine[0]?.issue_date || '', expiryDate: mine[0]?.expiry_date || '' },
      };
    }

    const docIds = mine.map((d) => `"${String(d.id).replace(/["\\]/g, '')}"`).join(',');
    const files = docIds
      ? await readRows(
          `hr_document_files?select=drive_file_id&document_id=in.(${encodeURIComponent(docIds)})&side=eq.${side}&is_deleted=eq.false&order=created_at.desc&limit=1`
        )
      : [];
    const fileId = String(files[0]?.drive_file_id || '');
    if (!/^[A-Za-z0-9_-]{10,}$/.test(fileId)) return fail(404, 'CHUA_CO_HINH', 'Chưa có hình.');

    const { url, secret } = env();
    if (!url || !secret) return fail(200, 'CHUA_CAI', 'Chưa cài script Google Drive nên chưa xem được hình. Hãy báo Quản lý.');
    const han = Date.now() + 10 * 60 * 1000;
    const kq = await callScript(url, { doc: fileId, han, ve: signTicket(secret, `doc|${fileId}|${han}`) });
    if (!kq.ok || !kq.data || !/^image\//.test(String(kq.mime))) {
      // Script bản cũ chưa biết lệnh đọc nên trả "Thiếu dữ liệu"
      return /thiếu dữ liệu/i.test(String(kq.loi || ''))
        ? fail(200, 'SCRIPT_CU', 'Script Google Drive chưa có phần xem hình. Hãy báo Quản lý cập nhật script.')
        : fail(200, 'LOI_DRIVE', kq.loi || 'Không đọc được hình trên Google Drive.');
    }
    return { status: 200, body: { ok: true, mime: kq.mime, data: kq.data } };
  } catch {
    return fail(502, 'LOI', 'Chưa tải được CCCD. Hãy thử lại.');
  }
}

/** POST: chọn việc theo action */
export const hrDrivePost = (b: any): Promise<HrDriveResponse> => (b?.action === 'xemCccd' ? hrCccdView(b) : hrDriveUpload(b));

export const config = { api: { bodyParser: { sizeLimit: '4.5mb' } } };

export default async function handler(req: any, res: any) {
  if (req.method === 'GET') {
    const r = hrDriveStatus();
    return res.status(r.status).json(r.body);
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, loi: 'Method not allowed' });
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  const r = await hrDrivePost(body || {});
  res.setHeader('Cache-Control', 'no-store');
  return res.status(r.status).json(r.body);
}
