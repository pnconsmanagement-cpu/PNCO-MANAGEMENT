/**
 * QUẢN LÝ HỒ SƠ NHÂN SỰ (sheet 0)
 *
 * Dữ liệu nằm trong các bảng riêng trên Supabase (tạo bằng file supabase_hr_records.sql):
 *   hr_document_types        danh mục loại giấy tờ
 *   hr_person_profiles       thông tin bổ sung của từng người
 *   hr_documents             mỗi giấy tờ 1 dòng (có ngày hết hạn, xóa mềm bằng is_deleted).
 *                            Gia hạn = thêm bản mới, bản cũ giữ làm lịch sử (replaced_by trỏ tới bản mới)
 *   hr_document_files        ảnh / file đính kèm (CCCD mặt trước, mặt sau...): chỉ lưu link, file nằm trên Google Drive
 *                            thư mục đặt ở mục 0.4 / "<STT>. <HỌ TÊN IN HOA>" (gửi qua /api/hr-drive)
 *   hr_project_requirements  giấy tờ bắt buộc của từng dự án
 *   hr_settings              cài đặt chung: link thư mục Google Drive lưu hồ sơ (mục 0.4)
 * Lưu hồ sơ 1 người qua hàm hr_save_person (1 giao dịch + chặn 2 máy đè dữ liệu của nhau).
 *
 * Máy chưa kết nối Supabase: lưu tạm trong localStorage của máy đó.
 * Thông tin gốc của nhân viên (họ tên, CCCD, hợp đồng...) vẫn lấy từ sheet 1 và sheet 2.
 */
import { getSupabaseClient, isSupabaseConfigured } from './supabaseService';

export type HrPersonType = 'PERMANENT' | 'SEASONAL';
export type HrDocType = string;

export interface HrDocTypeDef {
  code: HrDocType;
  name: string;
  short: string;
  hasExpiry: boolean;
  defaultValidityMonths?: number | null;
  sortOrder: number;
}

/** Danh mục mặc định (khớp với dữ liệu mẫu trong supabase_hr_records.sql) */
export const BUILTIN_DOC_TYPES: HrDocTypeDef[] = [
  { code: 'CCCD', name: 'Căn cước công dân (mặt trước + mặt sau)', short: 'CCCD', hasExpiry: true, sortOrder: 10 },
  { code: 'HDLD', name: 'Hợp đồng lao động', short: 'HĐLĐ', hasExpiry: true, sortOrder: 20 },
  { code: 'KHAM_SUC_KHOE', name: 'Giấy khám sức khỏe', short: 'Khám SK', hasExpiry: true, defaultValidityMonths: 12, sortOrder: 30 },
  { code: 'THE_AT_HAN_CAT', name: 'Thẻ an toàn hàn cắt', short: 'Thẻ AT hàn cắt', hasExpiry: true, defaultValidityMonths: 24, sortOrder: 40 },
  { code: 'THE_AT_TREN_CAO', name: 'Thẻ an toàn làm việc trên cao', short: 'Thẻ AT trên cao', hasExpiry: true, defaultValidityMonths: 24, sortOrder: 50 },
  { code: 'CC_XE_NANG', name: 'Chứng chỉ vận hành xe nâng', short: 'CC xe nâng', hasExpiry: true, sortOrder: 60 },
  { code: 'BAO_HIEM_24_7', name: 'Bảo hiểm tai nạn 24/7', short: 'BH 24/7', hasExpiry: true, defaultValidityMonths: 12, sortOrder: 70 },
  { code: 'CHUNG_CHI_NGHE', name: 'Chứng chỉ nghề khác (điện, giàn giáo...)', short: 'CC nghề', hasExpiry: true, sortOrder: 80 },
  { code: 'KHAC', name: 'Giấy tờ khác', short: 'Khác', hasExpiry: true, sortOrder: 90 },
];

/** Giấy tờ cơ bản mọi người cần có (dùng để tính "đủ hồ sơ") */
export const CORE_DOC_TYPES: HrDocType[] = ['CCCD', 'HDLD', 'KHAM_SUC_KHOE'];

export type HrFileSide = 'FRONT' | 'BACK' | 'PAGE';
export const FILE_SIDE_LABEL: Record<HrFileSide, string> = { FRONT: 'Mặt trước', BACK: 'Mặt sau', PAGE: 'Trang' };

export interface HrFile {
  id: string;
  side: HrFileSide;
  driveFileId?: string;
  driveUrl: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
}

/** File chọn trên máy, chưa tải lên (chỉ tồn tại trong hộp thoại đang sửa) */
export interface PendingFile {
  id: string;
  side: HrFileSide;
  file: Blob;
  fileName: string;
  previewUrl: string;
}

export interface HrDocument {
  id: string;
  type: HrDocType;
  name?: string;
  number?: string;
  issueDate?: string; // yyyy-mm-dd
  expiryDate?: string; // yyyy-mm-dd, trống = không thời hạn
  issuedBy?: string;
  fileUrl?: string;
  note?: string;
  /** Phiên bản trên Cloud (chuỗi updated_at nguyên gốc), trống = chưa lưu lên Cloud */
  version?: string;
  updatedBy?: string;
  /** Bản mới đã thay thế bản này khi gia hạn (có = bản cũ, chỉ để xem lịch sử) */
  replacedBy?: string;
  /** Khi gia hạn: id bản cũ mà bản này thay thế */
  replacesId?: string;
  files: HrFile[];
  /** Chỉ có khi đang sửa: file mới chờ tải lên */
  pendingFiles?: PendingFile[];
}

export interface HrProfile {
  key: string; // `${personType}:${personId}`
  personType: HrPersonType;
  personId: string;
  personCode: string;
  personName: string;
  dateOfBirth?: string;
  address?: string;
  emergencyContact?: string;
  note?: string;
  documents: HrDocument[];
  /** Phiên bản dòng hr_person_profiles trên Cloud */
  version?: string;
  updatedBy?: string;
}

export interface ProjectRequirement {
  projectId: string;
  docTypes: HrDocType[];
  requireContract: boolean;
  validUntilProjectEnd: boolean;
  version?: string;
}

export const DEFAULT_REQUIREMENT_DOCS: HrDocType[] = ['CCCD', 'KHAM_SUC_KHOE', 'THE_AT_TREN_CAO'];

export const defaultRequirement = (projectId: string): ProjectRequirement => ({
  projectId,
  docTypes: [...DEFAULT_REQUIREMENT_DOCS],
  requireContract: true,
  validUntilProjectEnd: false,
});

export interface HrStore {
  docTypes: HrDocTypeDef[];
  profiles: Record<string, HrProfile>;
  projectRules: Record<string, ProjectRequirement>;
}

/**
 * cloud           : đọc/ghi trực tiếp Supabase
 * local           : máy chưa kết nối Supabase, lưu trên máy
 * missing_tables  : có Supabase nhưng chưa chạy supabase_hr_records.sql (chỉ xem, không cho sửa)
 * offline         : có Supabase nhưng tải lỗi, đang xem bản sao trên máy (không cho sửa)
 */
export type HrMode = 'cloud' | 'local' | 'missing_tables' | 'offline';

export const profileKey = (type: HrPersonType, id: string) => `${type}:${id}`;

export const emptyStore = (): HrStore => ({ docTypes: [...BUILTIN_DOC_TYPES], profiles: {}, projectRules: {} });

const CACHE_KEY = 'pncons_hr_records_cache_v3';

// ---------------------------------------------------------------------
// Bộ nhớ trên máy
// ---------------------------------------------------------------------
export const loadCachedHrStore = (): HrStore => {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return emptyStore();
    return {
      docTypes: Array.isArray(raw.docTypes) && raw.docTypes.length ? raw.docTypes : [...BUILTIN_DOC_TYPES],
      profiles: raw.profiles && typeof raw.profiles === 'object' ? raw.profiles : {},
      projectRules: raw.projectRules && typeof raw.projectRules === 'object' ? raw.projectRules : {},
    };
  } catch {
    return emptyStore();
  }
};

const writeCache = (store: HrStore) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(store));
  } catch {}
};

// ---------------------------------------------------------------------
// Chuyển dòng Supabase <-> đối tượng app
// ---------------------------------------------------------------------
const s = (v: any): string | undefined => (v === null || v === undefined || v === '' ? undefined : String(v));
const dateOnly = (v: any): string | undefined => (v ? String(v).slice(0, 10) : undefined);

const rowToDoc = (r: any): HrDocument => ({
  id: String(r.id),
  type: String(r.doc_type),
  name: s(r.doc_name),
  number: s(r.doc_number),
  issueDate: dateOnly(r.issue_date),
  expiryDate: dateOnly(r.expiry_date),
  issuedBy: s(r.issued_by),
  fileUrl: s(r.file_url),
  note: s(r.note),
  version: s(r.updated_at),
  updatedBy: s(r.updated_by),
  replacedBy: s(r.replaced_by),
  files: [],
});

const rowToFile = (r: any): HrFile => ({
  id: String(r.id),
  side: (['FRONT', 'BACK', 'PAGE'].includes(r.side) ? r.side : 'PAGE') as HrFileSide,
  driveFileId: s(r.drive_file_id),
  driveUrl: String(r.drive_url),
  fileName: s(r.file_name),
  mimeType: s(r.mime_type),
  sizeBytes: r.size_bytes ? Number(r.size_bytes) : undefined,
});

const docToRow = (d: HrDocument) => ({
  id: d.id,
  doc_type: d.type,
  doc_name: d.name || '',
  doc_number: d.number || '',
  issue_date: d.issueDate || '',
  expiry_date: d.expiryDate || '',
  issued_by: d.issuedBy || '',
  file_url: d.fileUrl || '',
  note: d.note || '',
});

const applyProfileRow = (target: HrProfile, r: any) => {
  target.dateOfBirth = dateOnly(r.date_of_birth);
  target.address = s(r.address);
  target.emergencyContact = s(r.emergency_contact);
  target.note = s(r.note);
  target.version = s(r.updated_at);
  target.updatedBy = s(r.updated_by);
};

const blankProfile = (type: HrPersonType, id: string, code = '', name = ''): HrProfile => ({
  key: profileKey(type, id),
  personType: type,
  personId: id,
  personCode: code,
  personName: name,
  documents: [],
});

const isMissingTableError = (err: any) => {
  const msg = `${err?.code || ''} ${err?.message || ''}`;
  return /42P01|PGRST205|PGRST202|does not exist|schema cache|Could not find the (table|function)/i.test(msg);
};

/** Đọc toàn bộ các dòng của 1 bảng (Supabase mặc định chỉ trả 1000 dòng / lần) */
const fetchAll = async (client: any, table: string, build: (q: any) => any) => {
  const page = 1000;
  const rows: any[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build(client.from(table).select('*')).range(from, from + page - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < page) break;
  }
  return rows;
};

// ---------------------------------------------------------------------
// Tải
// ---------------------------------------------------------------------
export interface LoadHrResult {
  store: HrStore;
  mode: HrMode;
  error?: string;
}

export const loadHrStore = async (): Promise<LoadHrResult> => {
  const cached = loadCachedHrStore();
  if (!isSupabaseConfigured()) return { store: cached, mode: 'local' };
  const client = getSupabaseClient();
  if (!client) return { store: cached, mode: 'local' };

  try {
    const [typeRows, profileRows, docRows, fileRows, ruleRows] = await Promise.all([
      fetchAll(client, 'hr_document_types', (q) => q.order('sort_order')),
      fetchAll(client, 'hr_person_profiles', (q) => q.order('id')),
      fetchAll(client, 'hr_documents', (q) => q.eq('is_deleted', false).order('created_at')),
      fetchAll(client, 'hr_document_files', (q) => q.eq('is_deleted', false).order('created_at')),
      fetchAll(client, 'hr_project_requirements', (q) => q.order('id')),
    ]);
    const filesByDoc = new Map<string, HrFile[]>();
    for (const f of fileRows) {
      const list = filesByDoc.get(String(f.document_id)) || [];
      list.push(rowToFile(f));
      filesByDoc.set(String(f.document_id), list);
    }

    const store: HrStore = { docTypes: [], profiles: {}, projectRules: {} };
    store.docTypes = typeRows
      .filter((r) => r.is_active !== false)
      .map((r) => ({
        code: String(r.code),
        name: String(r.name),
        short: String(r.short_name || r.name),
        hasExpiry: r.has_expiry !== false,
        defaultValidityMonths: r.default_validity_months ?? null,
        sortOrder: Number(r.sort_order) || 100,
      }));
    if (store.docTypes.length === 0) store.docTypes = [...BUILTIN_DOC_TYPES];

    for (const r of profileRows) {
      const type: HrPersonType = r.person_type === 'SEASONAL' ? 'SEASONAL' : 'PERMANENT';
      const p = blankProfile(type, String(r.person_id), s(r.person_code) || '', s(r.person_name) || '');
      applyProfileRow(p, r);
      store.profiles[p.key] = p;
    }
    for (const r of docRows) {
      const type: HrPersonType = r.person_type === 'SEASONAL' ? 'SEASONAL' : 'PERMANENT';
      const key = profileKey(type, String(r.person_id));
      if (!store.profiles[key]) store.profiles[key] = blankProfile(type, String(r.person_id), s(r.person_code) || '', s(r.person_name) || '');
      const doc = rowToDoc(r);
      doc.files = filesByDoc.get(doc.id) || [];
      store.profiles[key].documents.push(doc);
    }
    for (const r of ruleRows) {
      store.projectRules[String(r.id)] = {
        projectId: String(r.id),
        docTypes: Array.isArray(r.required_doc_types) ? r.required_doc_types.map(String) : [],
        requireContract: r.require_contract !== false,
        validUntilProjectEnd: Boolean(r.valid_until_project_end),
        version: s(r.updated_at),
      };
    }
    writeCache(store);
    return { store, mode: 'cloud' };
  } catch (e: any) {
    if (isMissingTableError(e)) {
      return {
        store: cached,
        mode: 'missing_tables',
        error: 'Supabase chưa có bảng hồ sơ nhân sự. Vào Supabase → SQL Editor, chạy file supabase_hr_records.sql một lần.',
      };
    }
    return { store: cached, mode: 'offline', error: e?.message || String(e) };
  }
};

// ---------------------------------------------------------------------
// Lưu hồ sơ 1 người
// ---------------------------------------------------------------------
export interface SaveResult {
  success: boolean;
  message: string;
  conflict?: boolean;
  store: HrStore;
  /** Lưu không xong nhưng đã tải một số file lên Drive: hồ sơ đang sửa nên thay bằng bản này (file đã có link) */
  draft?: HrProfile;
}

const newDocId = () => {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `hrdoc-${(crypto as any).randomUUID()}`;
  } catch {}
  return `hrdoc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};
export { newDocId };

/** Kiểm tra dữ liệu trước khi lưu; trả về câu báo lỗi hoặc null */
export const validateProfile = (p: HrProfile, docTypes: HrDocTypeDef[]): string | null => {
  const known = new Set(docTypes.map((t) => t.code));
  for (const d of p.documents) {
    const label = d.name || docTypes.find((t) => t.code === d.type)?.short || d.type;
    if (!known.has(d.type)) return `Loại giấy tờ "${d.type}" không có trong danh mục.`;
    if (d.issueDate && d.expiryDate && d.expiryDate < d.issueDate) return `${label}: ngày hết hạn phải sau ngày cấp.`;
    if (d.fileUrl && !/^https?:\/\//i.test(d.fileUrl)) return `${label}: link file phải bắt đầu bằng http:// hoặc https://`;
  }
  return null;
};

const extFor = (mime: string, name: string) => {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'application/pdf') return 'pdf';
  const m = name.match(/\.([A-Za-z0-9]{2,5})$/);
  return m ? m[1].toLowerCase() : 'bin';
};

/** Ảnh thu nhỏ của file trên Drive (chỉ hiện khi trình duyệt đang đăng nhập Google có quyền xem thư mục) */
export const driveThumbUrl = (f: HrFile) => (f.driveFileId ? `https://drive.google.com/thumbnail?id=${f.driveFileId}&sz=w320` : null);

export interface DriveStatus {
  enabled: boolean;
  hasFolder: boolean;
  /** link thư mục đang khóa bằng biến GOOGLE_DRIVE_HR_FOLDER trên Vercel (rỗng = dùng cài đặt trong app) */
  fixedFolder?: string;
  /** false = app đang chạy nơi không có /api/hr-drive (vd mở file tĩnh) */
  reachable: boolean;
}

export const getDriveStatus = async (): Promise<DriveStatus> => {
  try {
    const r = await fetch('/api/hr-drive', { method: 'GET' });
    if (!r.ok) return { enabled: false, hasFolder: false, reachable: false };
    const j = await r.json();
    return { enabled: Boolean(j.enabled), hasFolder: Boolean(j.hasFolder), fixedFolder: String(j.fixedFolder || ''), reachable: true };
  } catch {
    return { enabled: false, hasFolder: false, reachable: false };
  }
};

// ---------------------------------------------------------------------
// CÀI ĐẶT LƯU HỒ SƠ (mục 0.4): link thư mục Google Drive
// ---------------------------------------------------------------------
const SETTINGS_CACHE_KEY = 'pncons_hr_settings_v1';
const DRIVE_FOLDER_KEY = 'drive_folder';
let driveFolderMemo: string | null = null;

/** ID thư mục từ link drive.google.com/drive/folders/<id> (hoặc chính ID); rỗng nếu không phải link thư mục */
export const driveFolderId = (v: string): string => {
  const t = String(v || '').trim();
  const m = t.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || t.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{10,}$/.test(t) ? t : '';
};

/** Link thư mục đã lưu gần nhất (đọc nhanh từ máy, dùng khi tải file lên) */
export const hrDriveFolderSetting = (): string => {
  if (driveFolderMemo !== null) return driveFolderMemo;
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_CACHE_KEY) || '{}');
    driveFolderMemo = String(raw?.[DRIVE_FOLDER_KEY] || '');
  } catch {
    driveFolderMemo = '';
  }
  return driveFolderMemo;
};

const rememberDriveFolder = (v: string) => {
  driveFolderMemo = v;
  try {
    localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify({ [DRIVE_FOLDER_KEY]: v }));
  } catch {
    /* bỏ qua */
  }
};

export type HrSettingsSource = 'cloud' | 'local' | 'missing_table';

/** Đọc link thư mục: Supabase (bảng hr_settings) nếu có, không thì bản lưu trên máy */
export const loadHrDriveFolder = async (): Promise<{ value: string; source: HrSettingsSource; error?: string }> => {
  const client: any = isSupabaseConfigured() ? getSupabaseClient() : null;
  if (!client) return { value: hrDriveFolderSetting(), source: 'local' };
  const { data, error } = await client.from('hr_settings').select('value').eq('key', DRIVE_FOLDER_KEY).maybeSingle();
  if (error) {
    const missing = /hr_settings|does not exist|schema cache|PGRST205|42P01/i.test(`${error.code} ${error.message}`);
    return { value: hrDriveFolderSetting(), source: missing ? 'missing_table' : 'local', error: error.message };
  }
  const value = String(data?.value || '');
  rememberDriveFolder(value);
  return { value, source: 'cloud' };
};

/** Lưu link thư mục (Supabase nếu có bảng, luôn nhớ thêm trên máy này) */
export const saveHrDriveFolder = async (value: string, updatedBy: string): Promise<{ ok: true; source: HrSettingsSource } | { ok: false; error: string }> => {
  const v = value.trim();
  if (v && !driveFolderId(v)) return { ok: false, error: 'Đây không phải link thư mục Google Drive (dạng drive.google.com/drive/folders/...).' };
  const client: any = isSupabaseConfigured() ? getSupabaseClient() : null;
  if (!client) {
    rememberDriveFolder(v);
    return { ok: true, source: 'local' };
  }
  const { error } = await client.from('hr_settings').upsert({ key: DRIVE_FOLDER_KEY, value: v, updated_by: updatedBy || null });
  if (error) {
    if (/hr_settings|does not exist|schema cache|PGRST205|42P01/i.test(`${error.code} ${error.message}`)) {
      return { ok: false, error: 'Supabase chưa có bảng cài đặt: chạy file supabase_hr_settings.sql trong SQL Editor rồi thử lại.' };
    }
    return { ok: false, error: error.message };
  }
  rememberDriveFolder(v);
  return { ok: true, source: 'cloud' };
};

/** Tên thư mục của 1 người trên Drive (khớp với máy chủ): "1. TRẦN ANH MINH", "TV01. NGUYỄN VĂN A" */
export const personFolderName = (type: HrPersonType, code: string, name: string): string => {
  const clean = (x: string, max: number) => String(x || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const c = clean(code, 40);
  const n = clean(String(name || '').normalize('NFC').toLocaleUpperCase('vi-VN'), 80);
  const m = c.match(/(\d+)\s*$/);
  const stt = m ? (type === 'SEASONAL' ? `TV${m[1]}` : String(parseInt(m[1], 10))) : c;
  return clean(n ? `${stt}. ${n}` : stt, 120);
};

const blobToBase64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(b);
  });

/** Gửi 1 file lên thư mục Drive của nhân sự */
const uploadToDrive = async (
  person: { personType: HrPersonType; personId: string; personCode: string; personName: string },
  pf: PendingFile,
  fileName: string
): Promise<{ ok: true; fileId: string; url: string } | { ok: false; error: string }> => {
  try {
    const r = await fetch('/api/hr-drive', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...person,
        folder: hrDriveFolderSetting(),
        fileName,
        mime: pf.file.type || 'application/octet-stream',
        data: await blobToBase64(pf.file),
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok || !j.url) return { ok: false, error: j.loi || `Lỗi máy chủ (HTTP ${r.status})` };
    return { ok: true, fileId: String(j.fileId || ''), url: String(j.url) };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
};

/** Tên file trên Drive: "CCCD - Mat truoc - PNC0001 - Nguyen Van A.jpg" */
const driveFileName = (typeShort: string, side: HrFileSide, person: { personCode: string; personName: string }, ext: string) => {
  const sideText = side === 'FRONT' ? ' - Mat truoc' : side === 'BACK' ? ' - Mat sau' : '';
  const plain = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  return plain(`${typeShort}${sideText} - ${person.personCode} - ${person.personName}`).replace(/[^A-Za-z0-9 ._-]+/g, '') + `.${ext}`;
};

/** Tải các file đang chờ của hồ sơ lên Drive; trả về hồ sơ đã có link (bỏ pendingFiles) hoặc lỗi */
const uploadPendingFiles = async (
  next: HrProfile,
  docTypes: HrDocTypeDef[]
): Promise<{ profile: HrProfile; newFileIds: Set<string> } | { error: string; partial: HrProfile }> => {
  const newFileIds = new Set<string>();
  // Chép hồ sơ: file nào tải xong thì chuyển từ "chờ" sang "đã có link", để bấm Lưu lại không tải trùng lên Drive
  const work: HrProfile = { ...next, documents: next.documents.map((d) => ({ ...d, files: [...d.files], pendingFiles: [...(d.pendingFiles || [])] })) };
  for (const d of work.documents) {
    while ((d.pendingFiles || []).length > 0) {
      const pf = d.pendingFiles![0];
      const short = docTypes.find((t) => t.code === d.type)?.short || d.type;
      const name = driveFileName(short, pf.side, next, extFor(pf.file.type, pf.fileName));
      const up = await uploadToDrive(next, pf, name);
      if (up.ok === false) return { error: `Chưa lưu được ${short} lên Google Drive: ${up.error}`, partial: work };
      d.files.push({ id: pf.id, side: pf.side, driveFileId: up.fileId || undefined, driveUrl: up.url, fileName: name, mimeType: pf.file.type, sizeBytes: pf.file.size });
      d.pendingFiles = d.pendingFiles!.slice(1);
      newFileIds.add(pf.id);
    }
  }
  return { profile: { ...work, documents: work.documents.map(({ pendingFiles, ...rest }) => rest) }, newFileIds };
};

/**
 * Thu nhỏ ảnh chụp điện thoại (thường 3–8 MB) xuống cạnh dài tối đa 1600px, JPEG chất lượng 0.82
 * để tải nhanh và tiết kiệm dung lượng. PDF giữ nguyên. Tối đa 10 MB / file.
 */
export const prepareUpload = async (file: File): Promise<{ blob: Blob; name: string } | { error: string }> => {
  const MAX = 10 * 1024 * 1024;
  if (file.type === 'application/pdf') {
    return file.size > MAX ? { error: 'File PDF lớn hơn 10 MB.' } : { blob: file, name: file.name };
  }
  if (!file.type.startsWith('image/')) return { error: 'Chỉ nhận ảnh (JPG, PNG...) hoặc PDF.' };
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được ảnh'));
      el.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob) return { error: 'Không nén được ảnh.' };
    return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
  } catch {
    // Trình duyệt không đọc được định dạng (vd HEIC trên máy tính): gửi nguyên file nếu đủ nhỏ
    return file.size > MAX ? { error: 'Ảnh lớn hơn 10 MB.' } : { blob: file, name: file.name };
  }
};

export const savePersonProfile = async (
  store: HrStore,
  mode: HrMode,
  input: HrProfile,
  updatedBy: string
): Promise<SaveResult> => {
  let next = input;
  const prev = store.profiles[next.key];
  const err = validateProfile(next, store.docTypes);
  if (err) return { success: false, message: err, store };

  if (mode === 'missing_tables' || mode === 'offline') {
    return { success: false, message: 'Chưa lưu được: đang không kết nối được bảng hồ sơ trên Supabase.', store };
  }

  // 1) Gửi ảnh / file mới lên Google Drive trước
  const prevForUpload = next;
  const up = await uploadPendingFiles(prevForUpload, store.docTypes);
  if ('error' in up) return { success: false, message: up.error, store, draft: up.partial };
  next = up.profile;

  if (mode === 'local') {
    const saved: HrProfile = {
      ...next,
      updatedBy,
      documents: next.documents.map((d) => {
        const { pendingFiles, ...rest } = d;
        return { ...rest, updatedBy };
      }),
    };
    // Gia hạn trên máy: đánh dấu bản cũ
    for (const d of saved.documents) {
      if (d.replacesId) {
        const old = saved.documents.find((x) => x.id === d.replacesId);
        if (old) old.replacedBy = d.id;
      }
    }
    const updated: HrStore = { ...store, profiles: { ...store.profiles, [next.key]: saved } };
    writeCache(updated);
    return { success: true, message: 'Đã lưu trên máy này (chưa kết nối Supabase Cloud).', store: updated };
  }

  const client = getSupabaseClient();
  if (!client) return { draft: next, success: false, message: 'Chưa cấu hình Supabase.', store };

  const prevDocs = new Map((prev?.documents || []).map((d) => [d.id, d]));
  const strip = (d: HrDocument) => JSON.stringify([docToRow(d), d.files.map((f) => f.id).sort()]);
  const changedDocs = next.documents.filter((d) => {
    const old = prevDocs.get(d.id);
    return !old || strip(old) !== strip(d);
  });
  const deletedIds = (prev?.documents || []).filter((d) => !next.documents.some((x) => x.id === d.id)).map((d) => d.id);
  const profileChanged =
    !prev ||
    (prev.dateOfBirth || '') !== (next.dateOfBirth || '') ||
    (prev.address || '') !== (next.address || '') ||
    (prev.emergencyContact || '') !== (next.emergencyContact || '') ||
    (prev.note || '') !== (next.note || '');

  if (!profileChanged && changedDocs.length === 0 && deletedIds.length === 0) {
    return { success: true, message: 'Không có thay đổi.', store };
  }

  const expectedDocs: Record<string, string> = {};
  for (const d of prev?.documents || []) if (d.version) expectedDocs[d.id] = d.version;

  // 2) Ghi vào bảng trong 1 giao dịch
  const payloadDocs = changedDocs.map((d) => {
    const old = prevDocs.get(d.id);
    return {
      ...docToRow(d),
      replaces_id: d.replacesId || '',
      new_files: d.files
        .filter((f) => !(old?.files || []).some((x) => x.id === f.id))
        .map((f) => ({ id: f.id, side: f.side, drive_file_id: f.driveFileId || '', drive_url: f.driveUrl, file_name: f.fileName, mime_type: f.mimeType, size_bytes: f.sizeBytes })),
      deleted_file_ids: (old?.files || []).filter((f) => !d.files.some((x) => x.id === f.id)).map((f) => f.id),
    };
  });

  try {
    const { data, error } = await client.rpc('hr_save_person', {
      p_person_type: next.personType,
      p_person_id: next.personId,
      p_person_code: next.personCode,
      p_person_name: next.personName,
      p_profile: profileChanged
        ? {
            date_of_birth: next.dateOfBirth || '',
            address: next.address || '',
            emergency_contact: next.emergencyContact || '',
            note: next.note || '',
          }
        : null,
      p_documents: payloadDocs,
      p_deleted_ids: deletedIds,
      p_expected: { profile: prev?.version ?? null, docs: expectedDocs },
      p_updated_by: updatedBy,
    });
    if (error) {
      if (isMissingTableError(error)) {
        return { draft: next, success: false, message: 'Supabase chưa có hàm hr_save_person. Hãy chạy file supabase_hr_records.sql.', store };
      }
      return { draft: next, success: false, message: `Lưu lên Cloud thất bại: ${error.message}`, store };
    }
    const res = data as any;
    if (!res?.ok) return { draft: next, success: false, conflict: Boolean(res?.conflict), message: res?.message || 'Lưu thất bại.', store };

    const saved = blankProfile(next.personType, next.personId, next.personCode, next.personName);
    if (res.profile) applyProfileRow(saved, res.profile);
    else if (prev) Object.assign(saved, { ...prev, documents: [] });
    saved.documents = Array.isArray(res.documents) ? res.documents.map(rowToDoc) : [];
    const files: any[] = Array.isArray(res.files) ? res.files : [];
    for (const d of saved.documents) d.files = files.filter((f) => String(f.document_id) === d.id).map(rowToFile);
    const updated: HrStore = { ...store, profiles: { ...store.profiles, [next.key]: saved } };
    writeCache(updated);
    return { success: true, message: 'Đã lưu hồ sơ lên Cloud.', store: updated };
  } catch (e: any) {
    return { draft: next, success: false, message: `Lưu lên Cloud thất bại: ${e?.message || String(e)}`, store };
  }
};

// ---------------------------------------------------------------------
// Lưu yêu cầu hồ sơ của dự án
// ---------------------------------------------------------------------
export const saveProjectRequirement = async (
  store: HrStore,
  mode: HrMode,
  rule: ProjectRequirement,
  project: { code?: string; name?: string },
  updatedBy: string
): Promise<SaveResult> => {
  if (mode === 'missing_tables' || mode === 'offline') {
    return { success: false, message: 'Chưa lưu được: đang không kết nối được bảng hồ sơ trên Supabase.', store };
  }
  if (mode === 'local') {
    const updated: HrStore = { ...store, projectRules: { ...store.projectRules, [rule.projectId]: rule } };
    writeCache(updated);
    return { success: true, message: 'Đã lưu trên máy này (chưa kết nối Supabase Cloud).', store: updated };
  }
  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase.', store };

  const prev = store.projectRules[rule.projectId];
  try {
    // Chặn đè: nếu máy khác vừa đổi yêu cầu của dự án này thì báo tải lại
    const { data: cur, error: curErr } = await client
      .from('hr_project_requirements')
      .select('updated_at')
      .eq('id', rule.projectId)
      .maybeSingle();
    if (curErr) return { success: false, message: `Lưu thất bại: ${curErr.message}`, store };
    if (cur && cur.updated_at !== prev?.version) {
      return {
        success: false,
        conflict: true,
        message: 'Yêu cầu hồ sơ của dự án này vừa được máy khác sửa. Bấm Tải lại rồi sửa lại.',
        store,
      };
    }
    const { data, error } = await client
      .from('hr_project_requirements')
      .upsert(
        {
          id: rule.projectId,
          project_code: project.code || null,
          project_name: project.name || null,
          required_doc_types: rule.docTypes,
          require_contract: rule.requireContract,
          valid_until_project_end: rule.validUntilProjectEnd,
          updated_by: updatedBy,
        },
        { onConflict: 'id' }
      )
      .select('updated_at')
      .single();
    if (error) return { success: false, message: `Lưu thất bại: ${error.message}`, store };
    const saved: ProjectRequirement = { ...rule, version: s(data?.updated_at) };
    const updated: HrStore = { ...store, projectRules: { ...store.projectRules, [rule.projectId]: saved } };
    writeCache(updated);
    return { success: true, message: 'Đã lưu yêu cầu hồ sơ của dự án.', store: updated };
  } catch (e: any) {
    return { success: false, message: `Lưu thất bại: ${e?.message || String(e)}`, store };
  }
};

// ---------------------------------------------------------------------
// Ngày tháng
// ---------------------------------------------------------------------
/** Đọc ngày dạng dd/mm/yyyy hoặc yyyy-mm-dd, trả về Date (0h) hoặc null */
export const parseAnyDate = (str?: string | null): Date | null => {
  if (!str) return null;
  const t = String(str).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  return null;
};

export const formatVnDate = (str?: string | null): string => {
  const d = parseAnyDate(str);
  if (!d) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

export const todayStart = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};

/** Số ngày còn lại tới ngày hết hạn (âm = đã quá hạn), null nếu không có ngày */
export const daysUntil = (str?: string | null, from: Date = todayStart()): number | null => {
  const d = parseAnyDate(str);
  if (!d) return null;
  return Math.round((d.getTime() - from.getTime()) / 86400000);
};

// ---------------------------------------------------------------------
// HỒ SƠ AN TOÀN trên link chấm công (chỉ xem, 1 người)
// ---------------------------------------------------------------------
/** Giấy tờ không thuộc hồ sơ an toàn */
const NON_SAFETY_DOC_TYPES = new Set<HrDocType>(['CCCD', 'HDLD', 'KHAC']);

export interface SafetyDoc {
  id: string;
  name: string;
  issueDate?: string;
  expiryDate?: string;
}

export type CccdSide = 'FRONT' | 'BACK';

export type SafetyDocsResult =
  | { ok: true; docs: SafetyDoc[]; missing: string[]; cccdSides: CccdSide[] }
  | { ok: false };

/**
 * Giấy tờ an toàn đang dùng của đúng 1 người.
 * Link chấm công có thể bị chuyển tiếp nên không tải số giấy tờ, link file và dữ liệu của người khác.
 */
export const loadSafetyDocs = async (type: HrPersonType, workerCode: string): Promise<SafetyDocsResult> => {
  const client: any = isSupabaseConfigured() ? getSupabaseClient() : null;
  if (!client || !workerCode) return { ok: false };
  try {
    // Hồ sơ gắn theo id, còn link chấm công chỉ có mã nhân viên
    const [people, types] = await Promise.all([
      client.from(type === 'PERMANENT' ? 'employees' : 'seasonal_workers').select('id').eq('code', workerCode),
      client.from('hr_document_types').select('code,name,sort_order').eq('is_active', true).order('sort_order'),
    ]);
    if (people.error || types.error || !people.data?.length) return { ok: false };
    const docs = await client
      .from('hr_documents')
      .select('id,doc_type,doc_name,issue_date,expiry_date')
      .eq('person_type', type)
      .in('person_id', people.data.map((p: any) => String(p.id)))
      .eq('is_deleted', false)
      .is('replaced_by', null);
    if (docs.error) return { ok: false };

    // CCCD: chỉ hỏi đã có hình mặt nào. Hình và số CCCD do máy chủ trả sau khi nhập đúng số (viewCccd)
    const cccdIds = docs.data.filter((d: any) => d.doc_type === 'CCCD').map((d: any) => String(d.id));
    const cccdFiles = cccdIds.length
      ? await client.from('hr_document_files').select('side').in('document_id', cccdIds).eq('is_deleted', false)
      : { data: [], error: null };
    if (cccdFiles.error) return { ok: false };
    const cccdSides = (['FRONT', 'BACK'] as CccdSide[]).filter((side) => cccdFiles.data.some((f: any) => f.side === side));

    const safetyTypes: { code: string; name: string }[] = types.data.filter((t: any) => !NON_SAFETY_DOC_TYPES.has(t.code));
    const result: SafetyDoc[] = [];
    const missing: string[] = [];
    for (const t of safetyTypes) {
      const rows = docs.data.filter((d: any) => d.doc_type === t.code);
      if (rows.length === 0) missing.push(t.name);
      for (const r of rows) {
        result.push({ id: String(r.id), name: s(r.doc_name) || t.name, issueDate: dateOnly(r.issue_date), expiryDate: dateOnly(r.expiry_date) });
      }
    }
    return { ok: true, docs: result, missing, cccdSides };
  } catch {
    return { ok: false };
  }
};

export type CccdResponse<T> = ({ ok: true } & T) | { ok: false; error: string };

const requestCccd = async <T>(body: Record<string, string>): Promise<CccdResponse<T>> => {
  try {
    const r = await fetch('/api/hr-drive', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'xemCccd', ...body }),
    });
    const j = await r.json();
    return j.ok ? j : { ok: false, error: j.loi || 'Chưa tải được CCCD. Hãy thử lại.' };
  } catch {
    return { ok: false, error: 'Chưa tải được CCCD. Hãy kiểm tra mạng rồi thử lại.' };
  }
};

/** Nhập đúng số CCCD của chính người này thì máy chủ mới trả thông tin */
export const viewCccd = (personType: HrPersonType, personCode: string, cccd: string) =>
  requestCccd<{ number: string; issueDate: string; expiryDate: string }>({ personType, personCode, cccd });

export const viewCccdImage = async (
  personType: HrPersonType,
  personCode: string,
  cccd: string,
  side: CccdSide
): Promise<CccdResponse<{ src: string }>> => {
  const r = await requestCccd<{ mime: string; data: string }>({ personType, personCode, cccd, side });
  return r.ok === true ? { ok: true, src: `data:${r.mime};base64,${r.data}` } : r;
};
