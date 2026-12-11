/**
 * QUẢN LÝ HỒ SƠ NHÂN SỰ (sheet 0)
 *
 * Dữ liệu nằm trong các bảng riêng trên Supabase (tạo bằng file supabase_hr_records.sql):
 *   hr_document_types        danh mục loại giấy tờ
 *   hr_person_profiles       thông tin bổ sung của từng người
 *   hr_documents             mỗi giấy tờ 1 dòng (có ngày hết hạn, xóa mềm bằng is_deleted)
 *   hr_project_requirements  giấy tờ bắt buộc của từng dự án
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
  { code: 'CCCD', name: 'Căn cước công dân (CCCD)', short: 'CCCD', hasExpiry: true, sortOrder: 10 },
  { code: 'THE_AN_TOAN', name: 'Thẻ an toàn lao động (huấn luyện ATVSLĐ)', short: 'Thẻ an toàn', hasExpiry: true, defaultValidityMonths: 24, sortOrder: 20 },
  { code: 'HDLD', name: 'Hợp đồng lao động (bản scan / HĐ thời vụ)', short: 'HĐLĐ', hasExpiry: true, sortOrder: 30 },
  { code: 'BAO_HIEM_24_7', name: 'Bảo hiểm tai nạn 24/7', short: 'BH 24/7', hasExpiry: true, defaultValidityMonths: 12, sortOrder: 40 },
  { code: 'CC_XE_NANG', name: 'Chứng chỉ vận hành xe nâng', short: 'CC xe nâng', hasExpiry: true, sortOrder: 50 },
  { code: 'KHAM_SUC_KHOE', name: 'Giấy khám sức khỏe', short: 'Khám SK', hasExpiry: true, defaultValidityMonths: 12, sortOrder: 60 },
  { code: 'CHUNG_CHI_NGHE', name: 'Chứng chỉ nghề khác (hàn, điện, giàn giáo...)', short: 'CC nghề', hasExpiry: true, sortOrder: 70 },
  { code: 'SO_YEU_LY_LICH', name: 'Sơ yếu lý lịch / Hồ sơ cá nhân', short: 'Lý lịch', hasExpiry: false, sortOrder: 80 },
  { code: 'KHAC', name: 'Giấy tờ khác', short: 'Khác', hasExpiry: true, sortOrder: 90 },
];

/** Giấy tờ cơ bản mọi người cần có (dùng để tính "đủ hồ sơ") */
export const CORE_DOC_TYPES: HrDocType[] = ['CCCD', 'THE_AN_TOAN', 'HDLD', 'BAO_HIEM_24_7'];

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

export const DEFAULT_REQUIREMENT_DOCS: HrDocType[] = ['CCCD', 'THE_AN_TOAN', 'BAO_HIEM_24_7'];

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

const CACHE_KEY = 'pncons_hr_records_cache_v2';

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
    const [typeRows, profileRows, docRows, ruleRows] = await Promise.all([
      fetchAll(client, 'hr_document_types', (q) => q.order('sort_order')),
      fetchAll(client, 'hr_person_profiles', (q) => q.order('id')),
      fetchAll(client, 'hr_documents', (q) => q.eq('is_deleted', false).order('created_at')),
      fetchAll(client, 'hr_project_requirements', (q) => q.order('id')),
    ]);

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
      store.profiles[key].documents.push(rowToDoc(r));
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

export const savePersonProfile = async (
  store: HrStore,
  mode: HrMode,
  next: HrProfile,
  updatedBy: string
): Promise<SaveResult> => {
  const prev = store.profiles[next.key];
  const err = validateProfile(next, store.docTypes);
  if (err) return { success: false, message: err, store };

  if (mode === 'missing_tables' || mode === 'offline') {
    return { success: false, message: 'Chưa lưu được: đang không kết nối được bảng hồ sơ trên Supabase.', store };
  }

  if (mode === 'local') {
    const saved: HrProfile = { ...next, updatedBy, documents: next.documents.map((d) => ({ ...d, updatedBy })) };
    const updated: HrStore = { ...store, profiles: { ...store.profiles, [next.key]: saved } };
    writeCache(updated);
    return { success: true, message: 'Đã lưu trên máy này (chưa kết nối Supabase Cloud).', store: updated };
  }

  const client = getSupabaseClient();
  if (!client) return { success: false, message: 'Chưa cấu hình Supabase.', store };

  const prevDocs = new Map((prev?.documents || []).map((d) => [d.id, d]));
  const strip = (d: HrDocument) => JSON.stringify(docToRow(d));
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
      p_documents: changedDocs.map(docToRow),
      p_deleted_ids: deletedIds,
      p_expected: { profile: prev?.version ?? null, docs: expectedDocs },
      p_updated_by: updatedBy,
    });
    if (error) {
      if (isMissingTableError(error)) {
        return { success: false, message: 'Supabase chưa có hàm hr_save_person. Hãy chạy file supabase_hr_records.sql.', store };
      }
      return { success: false, message: `Lưu lên Cloud thất bại: ${error.message}`, store };
    }
    const res = data as any;
    if (!res?.ok) return { success: false, conflict: Boolean(res?.conflict), message: res?.message || 'Lưu thất bại.', store };

    const saved = blankProfile(next.personType, next.personId, next.personCode, next.personName);
    if (res.profile) applyProfileRow(saved, res.profile);
    else if (prev) Object.assign(saved, { ...prev, documents: [] });
    saved.documents = Array.isArray(res.documents) ? res.documents.map(rowToDoc) : [];
    const updated: HrStore = { ...store, profiles: { ...store.profiles, [next.key]: saved } };
    writeCache(updated);
    return { success: true, message: 'Đã lưu hồ sơ lên Cloud.', store: updated };
  } catch (e: any) {
    return { success: false, message: `Lưu lên Cloud thất bại: ${e?.message || String(e)}`, store };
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
