import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  FolderOpen,
  HardHat,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { Employee, Project, SeasonalWorker } from '../types';
import {
  CORE_DOC_TYPES,
  HrDocType,
  HrDocTypeDef,
  HrDocument,
  HrMode,
  HrPersonType,
  HrProfile,
  HrStore,
  ProjectRequirement,
  daysUntil,
  defaultRequirement,
  formatVnDate,
  loadCachedHrStore,
  loadHrStore,
  newDocId,
  parseAnyDate,
  profileKey,
  savePersonProfile,
  saveProjectRequirement,
  validateProfile,
} from '../services/hrRecordsService';
import { searchIncludes } from '../utils/searchText';

export type HrSubTab = 'RECORDS' | 'EXPIRY' | 'PROJECT_CHECK';

// Danh mục loại giấy tờ đang dùng (tải từ bảng hr_document_types)
const DocTypesContext = React.createContext<HrDocTypeDef[]>([]);
const useDocTypes = () => React.useContext(DocTypesContext);
const labelOf = (types: HrDocTypeDef[], t: HrDocType) => types.find((d) => d.code === t)?.name || t;
const shortOf = (types: HrDocTypeDef[], t: HrDocType) => types.find((d) => d.code === t)?.short || t;

// ---------------------------------------------------------------------
// Gộp nhân sự từ sheet 1 (chính thức) và sheet 2 (thời vụ)
// ---------------------------------------------------------------------
interface HrPerson {
  key: string;
  type: HrPersonType;
  id: string;
  code: string;
  name: string;
  roleText: string; // Chức danh / Nghề
  unit: string; // Phòng ban / Dự án
  project: string; // Dự án đang làm (thời vụ)
  active: boolean;
  statusText: string;
  phone: string;
  idCard: string;
  joinDate: string;
  contractType?: string;
  contractNumber?: string;
  contractDuration?: string;
  contractEndDate?: string;
  profile?: HrProfile;
}

const buildPeople = (employees: Employee[], seasonal: SeasonalWorker[], store: HrStore): HrPerson[] => {
  const list: HrPerson[] = [];
  for (const e of employees) {
    const key = profileKey('PERMANENT', e.id);
    list.push({
      key,
      type: 'PERMANENT',
      id: e.id,
      code: e.code,
      name: e.fullName,
      roleText: e.title || '',
      unit: e.department || '',
      project: '',
      active: e.status !== 'RESIGNED',
      statusText: e.status === 'RESIGNED' ? 'Đã nghỉ' : e.status === 'LEAVE' ? 'Tạm nghỉ' : 'Đang làm',
      phone: e.phone || '',
      idCard: e.idCard || '',
      joinDate: e.joinDate || '',
      contractType: e.contractType,
      contractNumber: e.contractNumber,
      contractDuration: e.contractDuration,
      contractEndDate: e.contractEndDate,
      profile: store.profiles[key],
    });
  }
  for (const w of seasonal) {
    const key = profileKey('SEASONAL', w.id);
    list.push({
      key,
      type: 'SEASONAL',
      id: w.id,
      code: w.code,
      name: w.fullName,
      roleText: [w.trade, w.skillLevel].filter(Boolean).join(' • '),
      unit: w.project || w.teamName || '',
      project: w.project || '',
      active: w.status !== 'COMPLETED',
      statusText: w.status === 'COMPLETED' ? 'Đã thanh lý' : w.status === 'PAUSED' ? 'Tạm ngưng' : 'Đang thi công',
      phone: w.phone || '',
      idCard: w.idCard || '',
      joinDate: w.joinDate || '',
      profile: store.profiles[key],
    });
  }
  return list;
};

const isIndefiniteContract = (p: HrPerson) => {
  const t = `${p.contractType || ''} ${p.contractDuration || ''}`.toLowerCase();
  return t.includes('không xác định') || t.includes('vô thời hạn');
};

/** Giấy tờ mới nhất của 1 loại (ưu tiên bản còn hạn xa nhất / không thời hạn) */
const bestDocOfType = (profile: HrProfile | undefined, type: HrDocType): HrDocument | undefined => {
  const docs = (profile?.documents || []).filter((d) => d.type === type);
  if (docs.length === 0) return undefined;
  return [...docs].sort((a, b) => {
    const da = parseAnyDate(a.expiryDate)?.getTime() ?? Number.POSITIVE_INFINITY;
    const db = parseAnyDate(b.expiryDate)?.getTime() ?? Number.POSITIVE_INFINITY;
    return db - da;
  })[0];
};

/** Tình trạng HĐLĐ: NV chính thức lấy từ sheet 1.1, nếu chưa có thì dùng giấy tờ HĐLĐ trong hồ sơ (thợ thời vụ dùng giấy tờ HĐLĐ) */
interface ContractInfo {
  kind: 'INDEFINITE' | 'DATED' | 'NO_DATE' | 'NONE';
  endDate?: string;
  label: string;
  number?: string;
  fromDoc: boolean;
}
const contractInfo = (p: HrPerson): ContractInfo => {
  if (p.type === 'PERMANENT' && p.contractType) {
    if (isIndefiniteContract(p)) return { kind: 'INDEFINITE', label: p.contractType, number: p.contractNumber, fromDoc: false };
    if (parseAnyDate(p.contractEndDate)) return { kind: 'DATED', endDate: p.contractEndDate, label: p.contractType, number: p.contractNumber, fromDoc: false };
  }
  const doc = bestDocOfType(p.profile, 'HDLD');
  if (doc) {
    const label = doc.name || 'Hợp đồng lao động';
    return doc.expiryDate
      ? { kind: 'DATED', endDate: doc.expiryDate, label, number: doc.number, fromDoc: true }
      : { kind: 'INDEFINITE', label, number: doc.number, fromDoc: true };
  }
  if (p.type === 'PERMANENT' && p.contractType) return { kind: 'NO_DATE', label: p.contractType, number: p.contractNumber, fromDoc: false };
  return { kind: 'NONE', label: 'Chưa có HĐLĐ', fromDoc: false };
};

/** Đã có giấy tờ loại này chưa (HĐLĐ của NV chính thức tính cả HĐ khai ở sheet 1.1) */
const hasDocOrContract = (p: HrPerson, t: HrDocType) =>
  t === 'HDLD' ? contractInfo(p).kind !== 'NONE' : Boolean(p.profile?.documents.some((d) => d.type === t));

// ---------------------------------------------------------------------
// Kiểu hiển thị chung
// ---------------------------------------------------------------------
const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500';
const filterCls =
  'px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500';

const TypeBadge: React.FC<{ type: HrPersonType }> = ({ type }) =>
  type === 'PERMANENT' ? (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold whitespace-nowrap">
      <Users className="w-3 h-3" /> Chính thức
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold whitespace-nowrap">
      <HardHat className="w-3 h-3" /> Thời vụ
    </span>
  );

const ExpiryPill: React.FC<{ date?: string; warnDays?: number; emptyText?: string }> = ({ date, warnDays = 30, emptyText = 'Không thời hạn' }) => {
  const d = daysUntil(date);
  if (d === null) return <span className="text-[11px] text-slate-500">{emptyText}</span>;
  const cls =
    d < 0
      ? 'bg-rose-100 text-rose-800 border-rose-300'
      : d <= warnDays
      ? 'bg-amber-100 text-amber-800 border-amber-300'
      : 'bg-emerald-50 text-emerald-800 border-emerald-200';
  const txt = d < 0 ? `Quá hạn ${-d} ngày` : d === 0 ? 'Hết hạn hôm nay' : `Còn ${d} ngày`;
  return (
    <span className={`inline-flex flex-col leading-tight px-1.5 py-0.5 rounded border text-[10px] font-bold ${cls}`}>
      <span>{formatVnDate(date)}</span>
      <span className="font-semibold">{txt}</span>
    </span>
  );
};

const SummaryCard: React.FC<{ label: string; value: React.ReactNode; sub?: string; tone?: 'sky' | 'rose' | 'amber' | 'emerald' | 'slate' }> = ({
  label,
  value,
  sub,
  tone = 'slate',
}) => {
  const toneCls = {
    sky: 'text-sky-700',
    rose: 'text-rose-700',
    amber: 'text-amber-700',
    emerald: 'text-emerald-700',
    slate: 'text-slate-800',
  }[tone];
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
      <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">{label}</div>
      <div className={`text-2xl font-black mt-1 ${toneCls}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
};

// ---------------------------------------------------------------------
// Hộp thoại hồ sơ 1 người
// ---------------------------------------------------------------------
interface ProfileModalProps {
  person: HrPerson;
  canEdit: boolean;
  onClose: () => void;
  onSave: (profile: HrProfile) => Promise<{ success: boolean; message: string; conflict?: boolean }>;
  onReload: () => void;
}

const ProfileModal: React.FC<ProfileModalProps> = ({ person, canEdit, onClose, onSave, onReload }) => {
  const docTypes = useDocTypes();
  const [draft, setDraft] = useState<HrProfile>(() =>
    person.profile
      ? JSON.parse(JSON.stringify(person.profile))
      : {
          key: person.key,
          personType: person.type,
          personId: person.id,
          personCode: person.code,
          personName: person.name,
          documents: [],
        }
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; conflict?: boolean } | null>(null);

  const setDoc = (id: string, patch: Partial<HrDocument>) =>
    setDraft((p) => ({ ...p, documents: p.documents.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));

  const addDoc = (type: HrDocType) =>
    setDraft((p) => ({
      ...p,
      documents: [
        ...p.documents,
        { id: newDocId(), type, number: type === 'CCCD' ? person.idCard || undefined : undefined },
      ],
    }));

  const missingCommon = CORE_DOC_TYPES.filter((t) => !hasDocOrContract({ ...person, profile: draft }, t));

  const submit = async () => {
    const toSave: HrProfile = { ...draft, personCode: person.code, personName: person.name };
    const err = validateProfile(toSave, docTypes);
    if (err) {
      setMsg({ ok: false, text: err });
      return;
    }
    setBusy(true);
    setMsg(null);
    const res = await onSave(toSave);
    setBusy(false);
    setMsg({ ok: res.success, text: res.message, conflict: res.conflict });
    if (res.success) onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/50 flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto no-print">
      <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl my-4">
        <div className="flex items-start justify-between gap-3 p-4 border-b border-slate-200 bg-gradient-to-r from-[#0f3d64] to-[#174877] text-white rounded-t-2xl">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-sky-200">Hồ sơ nhân sự</div>
            <div className="text-lg font-black truncate">
              {person.name} <span className="text-sky-200 font-mono text-sm">({person.code})</span>
            </div>
            <div className="text-xs text-sky-100 truncate">
              {person.type === 'PERMANENT' ? 'Nhân viên chính thức' : 'Nhân viên thời vụ'} • {person.roleText || '—'} • {person.unit || '—'}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-sky-100 hover:text-white rounded-md hover:bg-white/10 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Thông tin lấy từ sheet gốc */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <div className="text-slate-500 font-semibold">Số CCCD</div>
              <div className="font-bold text-slate-900 font-mono">{person.idCard || '—'}</div>
            </div>
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <div className="text-slate-500 font-semibold">Điện thoại</div>
              <div className="font-bold text-slate-900">{person.phone || '—'}</div>
            </div>
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <div className="text-slate-500 font-semibold">Ngày vào làm</div>
              <div className="font-bold text-slate-900">{person.joinDate || '—'}</div>
            </div>
            <div className="bg-slate-50 rounded-lg p-2 border border-slate-200">
              <div className="text-slate-500 font-semibold">Hợp đồng lao động</div>
              {(() => {
                const c = contractInfo({ ...person, profile: draft });
                return (
                  <div className="font-bold text-slate-900">
                    {c.label}
                    {c.kind === 'DATED' && <div className="mt-0.5"><ExpiryPill date={c.endDate} /></div>}
                    {c.kind === 'INDEFINITE' && <div className="text-[10px] text-emerald-700">Không thời hạn</div>}
                    {c.fromDoc && <div className="text-[10px] text-slate-500">(theo giấy tờ HĐLĐ bên dưới)</div>}
                  </div>
                );
              })()}
            </div>
          </div>
          <p className="text-[11px] text-slate-500 -mt-2">
            Họ tên, CCCD, điện thoại sửa ở sheet {person.type === 'PERMANENT' ? '1.1 Danh Sách Nhân Viên (cả hợp đồng lao động)' : '2.1 Danh Sách Thời Vụ. Hợp đồng thời vụ: thêm giấy tờ HĐLĐ bên dưới'}.
          </p>

          {/* Thông tin bổ sung */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="text-xs font-semibold text-slate-700 space-y-1">
              <span>Ngày sinh</span>
              <input
                type="date"
                disabled={!canEdit}
                className={inputCls}
                value={draft.dateOfBirth || ''}
                onChange={(e) => setDraft({ ...draft, dateOfBirth: e.target.value || undefined })}
              />
            </label>
            <label className="text-xs font-semibold text-slate-700 space-y-1">
              <span>Địa chỉ thường trú</span>
              <input
                disabled={!canEdit}
                className={inputCls}
                value={draft.address || ''}
                onChange={(e) => setDraft({ ...draft, address: e.target.value || undefined })}
              />
            </label>
            <label className="text-xs font-semibold text-slate-700 space-y-1">
              <span>Liên hệ khẩn cấp</span>
              <input
                disabled={!canEdit}
                className={inputCls}
                placeholder="Tên – SĐT người thân"
                value={draft.emergencyContact || ''}
                onChange={(e) => setDraft({ ...draft, emergencyContact: e.target.value || undefined })}
              />
            </label>
          </div>

          {/* Giấy tờ */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-black text-[#0f3d64] flex items-center gap-1.5">
                <FileText className="w-4 h-4" /> Giấy tờ & chứng chỉ ({draft.documents.length})
              </h4>
              {canEdit && (
                <div className="flex flex-wrap gap-1">
                  {docTypes.map((t) => (
                    <button
                      key={t.code}
                      type="button"
                      title={t.name}
                      onClick={() => addDoc(t.code)}
                      className="px-2 py-1 rounded-md border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> {t.short}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {missingCommon.length > 0 && (
              <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                Chưa có: {missingCommon.map((t) => shortOf(docTypes, t)).join(', ')} (giấy tờ cơ bản khi vào công trình).
              </div>
            )}
            {draft.documents.length === 0 ? (
              <div className="text-xs text-slate-500 italic border border-dashed border-slate-300 rounded-lg p-4 text-center">
                Chưa có giấy tờ nào. Bấm các nút phía trên để thêm.
              </div>
            ) : (
              <div className="space-y-2">
                {draft.documents.map((d) => {
                  const def = docTypes.find((x) => x.code === d.type);
                  return (
                    <div key={d.id} className="border border-slate-200 rounded-xl p-2.5 bg-slate-50/60">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <select
                            disabled={!canEdit}
                            className="px-2 py-1 rounded-md border border-slate-300 bg-white text-xs font-bold text-slate-900"
                            value={d.type}
                            onChange={(e) => setDoc(d.id, { type: e.target.value as HrDocType })}
                          >
                            {docTypes.map((t) => (
                              <option key={t.code} value={t.code}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                          {def?.hasExpiry && <ExpiryPill date={d.expiryDate} />}
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setDraft((p) => ({ ...p, documents: p.documents.filter((x) => x.id !== d.id) }))}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                            title="Xóa giấy tờ này"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                        <input
                          disabled={!canEdit}
                          className={`${inputCls} md:col-span-2`}
                          placeholder="Tên cụ thể (vd: Chứng chỉ hàn 6G)"
                          value={d.name || ''}
                          onChange={(e) => setDoc(d.id, { name: e.target.value || undefined })}
                        />
                        <input
                          disabled={!canEdit}
                          className={inputCls}
                          placeholder="Số giấy tờ"
                          value={d.number || ''}
                          onChange={(e) => setDoc(d.id, { number: e.target.value || undefined })}
                        />
                        <label className="text-[10px] text-slate-500 font-semibold">
                          Ngày cấp
                          <input
                            type="date"
                            disabled={!canEdit}
                            className={inputCls}
                            value={d.issueDate || ''}
                            onChange={(e) => setDoc(d.id, { issueDate: e.target.value || undefined })}
                          />
                        </label>
                        <label className="text-[10px] text-slate-500 font-semibold">
                          Ngày hết hạn{def?.defaultValidityMonths ? ` (thường ${def.defaultValidityMonths} tháng)` : ''}
                          <input
                            type="date"
                            disabled={!canEdit}
                            className={inputCls}
                            value={d.expiryDate || ''}
                            onChange={(e) => setDoc(d.id, { expiryDate: e.target.value || undefined })}
                          />
                        </label>
                        <input
                          disabled={!canEdit}
                          className={inputCls}
                          placeholder="Nơi cấp"
                          value={d.issuedBy || ''}
                          onChange={(e) => setDoc(d.id, { issuedBy: e.target.value || undefined })}
                        />
                        <div className="md:col-span-4 flex items-center gap-1">
                          <input
                            disabled={!canEdit}
                            className={inputCls}
                            placeholder="Link file scan (Google Drive, OneDrive...)"
                            value={d.fileUrl || ''}
                            onChange={(e) => setDoc(d.id, { fileUrl: e.target.value || undefined })}
                          />
                          {d.fileUrl && /^https?:\/\//i.test(d.fileUrl) && (
                            <a
                              href={d.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-sky-700 hover:bg-sky-50 rounded shrink-0"
                              title="Mở file"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          )}
                        </div>
                        <input
                          disabled={!canEdit}
                          className={`${inputCls} md:col-span-2`}
                          placeholder="Ghi chú"
                          value={d.note || ''}
                          onChange={(e) => setDoc(d.id, { note: e.target.value || undefined })}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <label className="text-xs font-semibold text-slate-700 space-y-1 block">
            <span>Ghi chú hồ sơ</span>
            <textarea
              disabled={!canEdit}
              rows={2}
              className={inputCls}
              value={draft.note || ''}
              onChange={(e) => setDraft({ ...draft, note: e.target.value || undefined })}
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 p-3 border-t border-slate-200 bg-slate-50 rounded-b-2xl">
          <div className={`text-xs font-semibold flex items-center gap-2 ${msg ? (msg.ok ? 'text-emerald-700' : 'text-rose-700') : 'text-slate-500'}`}>
            <span>{msg?.text || (canEdit ? '' : 'Chỉ xem: không sửa được hồ sơ lúc này.')}</span>
            {msg?.conflict && (
              <button
                type="button"
                onClick={() => {
                  onReload();
                  onClose();
                }}
                className="px-2 py-1 rounded-md bg-amber-500 text-white font-bold cursor-pointer"
              >
                Tải lại
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-bold text-slate-700 hover:bg-white cursor-pointer">
              Đóng
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={busy}
                onClick={submit}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu hồ sơ
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------
// TAB CHÍNH
// ---------------------------------------------------------------------
interface HrManagementTabProps {
  employees: Employee[];
  seasonalWorkers: SeasonalWorker[];
  projects: Project[];
  subTab: HrSubTab;
  onSelectSubTab: (sub: HrSubTab) => void;
  canViewSub: (sub: HrSubTab) => boolean;
  /** Tên đăng nhập người đang sửa (ghi vào cột updated_by) */
  currentUsername: string;
}

export const HrManagementTab: React.FC<HrManagementTabProps> = ({
  employees,
  seasonalWorkers,
  projects,
  subTab,
  onSelectSubTab,
  canViewSub,
  currentUsername,
}) => {
  const [store, setStore] = useState<HrStore>(() => loadCachedHrStore());
  const [mode, setMode] = useState<HrMode>('local');
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openPersonKey, setOpenPersonKey] = useState<string | null>(null);

  const reload = async () => {
    setLoading(true);
    const res = await loadHrStore();
    setStore(res.store);
    setMode(res.mode);
    setLoadError(res.error || null);
    setLoading(false);
    setLoaded(true);
  };

  useEffect(() => {
    void reload();
    const onCfgChanged = () => void reload();
    window.addEventListener('pncons-supabase-config-changed', onCfgChanged);
    return () => window.removeEventListener('pncons-supabase-config-changed', onCfgChanged);
  }, []);

  const writable = loaded && (mode === 'cloud' || mode === 'local');

  const people = useMemo(() => buildPeople(employees, seasonalWorkers, store), [employees, seasonalWorkers, store]);
  const openPerson = openPersonKey ? people.find((p) => p.key === openPersonKey) : undefined;

  const saveProfile = async (profile: HrProfile) => {
    const res = await savePersonProfile(store, mode, profile, currentUsername);
    setStore(res.store);
    return res;
  };

  const saveRule = async (rule: ProjectRequirement) => {
    const project = projects.find((p) => p.id === rule.projectId);
    const res = await saveProjectRequirement(store, mode, rule, { code: project?.code, name: project?.name }, currentUsername);
    setStore(res.store);
    return res;
  };

  const subTabs: Array<{ id: HrSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'RECORDS', label: '0.1 Hồ Sơ Nhân Sự', icon: FolderOpen },
    { id: 'EXPIRY', label: '0.2 Cảnh Báo Hết Hạn', icon: BellRing },
    { id: 'PROJECT_CHECK', label: '0.3 Kiểm Tra Vào Dự Án', icon: ClipboardCheck },
  ];

  return (
    <DocTypesContext.Provider value={store.docTypes}>
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-xl p-2 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {subTabs
            .filter((t) => canViewSub(t.id))
            .map((t) => {
              const Icon = t.icon;
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectSubTab(t.id)}
                  className={`px-3 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transition cursor-pointer ${
                    active ? 'bg-violet-600 text-white shadow-sm' : 'bg-slate-50 text-slate-700 hover:bg-violet-50 border border-slate-200'
                  }`}
                >
                  <Icon className="w-4 h-4" /> {t.label}
                </button>
              );
            })}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span
            className={`font-semibold flex items-center gap-1 ${mode === 'cloud' ? 'text-emerald-700' : mode === 'local' ? 'text-sky-700' : 'text-amber-700'}`}
          >
            {mode === 'cloud' && 'Đang lưu trên Supabase'}
            {mode === 'local' && 'Chưa kết nối Supabase: lưu trên máy này'}
            {mode === 'offline' && 'Không tải được Cloud: chỉ xem bản trên máy'}
            {mode === 'missing_tables' && 'Supabase chưa có bảng hồ sơ'}
          </span>
          <button
            type="button"
            onClick={() => void reload()}
            disabled={loading}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-bold hover:bg-slate-50 flex items-center gap-1 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại
          </button>
        </div>
      </div>

      {loadError && (mode === 'missing_tables' || mode === 'offline') && (
        <div className="px-4 py-3 bg-amber-50 border border-amber-400 rounded-xl text-xs sm:text-sm text-amber-950 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            <div className="font-bold">
              {mode === 'missing_tables' ? 'Cần tạo bảng hồ sơ nhân sự trên Supabase' : 'Không tải được hồ sơ từ Supabase'}
            </div>
            <div>{loadError}</div>
            <div className="mt-1">Trong lúc này chỉ xem được bản lưu trên máy, chưa sửa được để tránh lệch dữ liệu giữa các máy.</div>
          </div>
        </div>
      )}

      {subTab === 'RECORDS' && canViewSub('RECORDS') && <RecordsView people={people} onOpen={setOpenPersonKey} />}
      {subTab === 'EXPIRY' && canViewSub('EXPIRY') && <ExpiryView people={people} onOpen={setOpenPersonKey} />}
      {subTab === 'PROJECT_CHECK' && canViewSub('PROJECT_CHECK') && (
        <ProjectCheckView
          people={people}
          projects={projects}
          rules={store.projectRules}
          onSaveRule={saveRule}
          onOpen={setOpenPersonKey}
          canEdit={writable}
          onReload={() => void reload()}
        />
      )}

      {openPerson && (
        <ProfileModal
          person={openPerson}
          canEdit={writable && canViewSub('RECORDS')}
          onClose={() => setOpenPersonKey(null)}
          onSave={saveProfile}
          onReload={() => void reload()}
        />
      )}
    </div>
    </DocTypesContext.Provider>
  );
};

// ---------------------------------------------------------------------
// 0.1 HỒ SƠ NHÂN SỰ
// ---------------------------------------------------------------------
const RecordsView: React.FC<{ people: HrPerson[]; onOpen: (key: string) => void }> = ({ people, onOpen }) => {
  const docTypes = useDocTypes();
  const [q, setQ] = useState('');
  const [type, setType] = useState<'ALL' | HrPersonType>('ALL');
  const [status, setStatus] = useState<'ACTIVE' | 'ALL' | 'INACTIVE'>('ACTIVE');
  const [docFilter, setDocFilter] = useState<'ALL' | 'MISSING' | 'HAS_EXPIRED'>('ALL');

  const core = CORE_DOC_TYPES;
  const coreText = core.map((t) => shortOf(docTypes, t)).join(' • ');
  const rows = people.filter((p) => {
    if (type !== 'ALL' && p.type !== type) return false;
    if (status === 'ACTIVE' && !p.active) return false;
    if (status === 'INACTIVE' && p.active) return false;
    if (q && !searchIncludes(`${p.code} ${p.name} ${p.roleText} ${p.unit} ${p.idCard} ${p.phone}`, q)) return false;
    const docs = p.profile?.documents || [];
    if (docFilter === 'MISSING' && core.every((t) => hasDocOrContract(p, t))) return false;
    if (docFilter === 'HAS_EXPIRED' && !docs.some((d) => (daysUntil(d.expiryDate) ?? 1) < 0)) return false;
    return true;
  });

  const active = people.filter((p) => p.active);
  const withProfile = active.filter((p) => (p.profile?.documents.length || 0) > 0).length;
  const complete = active.filter((p) => core.every((t) => hasDocOrContract(p, t))).length;

  return (
    <div className="space-y-3">
      <div className="bg-gradient-to-r from-[#2e1065] to-[#4c1d95] text-white rounded-2xl p-4 shadow-md">
        <div className="text-lg font-black flex items-center gap-2">
          <FolderOpen className="w-5 h-5" /> 0.1 HỒ SƠ NHÂN SỰ
        </div>
        <p className="text-xs text-violet-100 mt-1 max-w-3xl">
          Toàn bộ nhân sự chính thức và thời vụ ở một nơi. Bấm "Mở hồ sơ" để thêm giấy tờ: CCCD, thẻ an toàn, HĐLĐ, bảo hiểm 24/7, chứng chỉ xe nâng, khám sức khỏe... kèm ngày hết hạn và link file scan.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard label="Nhân sự đang làm" value={active.length} sub={`${active.filter((p) => p.type === 'PERMANENT').length} chính thức • ${active.filter((p) => p.type === 'SEASONAL').length} thời vụ`} tone="sky" />
        <SummaryCard label="Đã có hồ sơ giấy tờ" value={`${withProfile}/${active.length}`} tone="emerald" />
        <SummaryCard label="Đủ giấy tờ cơ bản" value={`${complete}/${active.length}`} sub={coreText} tone="emerald" />
        <SummaryCard label="Thiếu giấy tờ cơ bản" value={active.length - complete} tone={active.length - complete > 0 ? 'amber' : 'slate'} />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-xs flex flex-wrap gap-2">
        <input className={`${filterCls} w-full max-w-xs`} placeholder="Tìm họ tên, mã NV, CCCD, SĐT..." value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={filterCls} value={type} onChange={(e) => setType(e.target.value as any)}>
          <option value="ALL">Tất cả loại nhân sự</option>
          <option value="PERMANENT">Chính thức</option>
          <option value="SEASONAL">Thời vụ</option>
        </select>
        <select className={filterCls} value={status} onChange={(e) => setStatus(e.target.value as any)}>
          <option value="ACTIVE">Đang làm</option>
          <option value="INACTIVE">Đã nghỉ / thanh lý</option>
          <option value="ALL">Tất cả trạng thái</option>
        </select>
        <select className={filterCls} value={docFilter} onChange={(e) => setDocFilter(e.target.value as any)}>
          <option value="ALL">Tất cả hồ sơ</option>
          <option value="MISSING">Thiếu giấy tờ cơ bản</option>
          <option value="HAS_EXPIRED">Có giấy tờ đã hết hạn</option>
        </select>
        <span className="text-xs text-slate-500 self-center">{rows.length} người</span>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#0f3d64] text-white">
            <tr>
              <th className="px-2 py-2 text-left">STT</th>
              <th className="px-2 py-2 text-left">Mã NV</th>
              <th className="px-2 py-2 text-left">Họ và tên</th>
              <th className="px-2 py-2 text-left">Loại</th>
              <th className="px-2 py-2 text-left">Chức danh / Nghề</th>
              <th className="px-2 py-2 text-left">Bộ phận / Dự án</th>
              <th className="px-2 py-2 text-left">CCCD</th>
              <th className="px-2 py-2 text-left">HĐLĐ hết hạn</th>
              <th className="px-2 py-2 text-left">Giấy tờ</th>
              <th className="px-2 py-2 text-left">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => {
              const docs = p.profile?.documents || [];
              return (
                <tr key={p.key} className="border-b border-slate-100 hover:bg-violet-50/40">
                  <td className="px-2 py-2 text-slate-500">{i + 1}</td>
                  <td className="px-2 py-2 font-mono font-bold text-slate-800">{p.code}</td>
                  <td className="px-2 py-2">
                    <div className="font-bold text-slate-900">{p.name}</div>
                    <div className={`text-[10px] ${p.active ? 'text-emerald-700' : 'text-slate-400'}`}>{p.statusText}</div>
                  </td>
                  <td className="px-2 py-2"><TypeBadge type={p.type} /></td>
                  <td className="px-2 py-2 text-slate-700">{p.roleText || '—'}</td>
                  <td className="px-2 py-2 text-slate-700">{p.unit || '—'}</td>
                  <td className="px-2 py-2 font-mono text-slate-700">{p.idCard || <span className="text-rose-600 font-sans font-semibold">Chưa có</span>}</td>
                  <td className="px-2 py-2">
                    {(() => {
                      const c = contractInfo(p);
                      if (c.kind === 'INDEFINITE') return <span className="text-[11px] text-emerald-700 font-semibold">Không thời hạn</span>;
                      if (c.kind === 'DATED') return <ExpiryPill date={c.endDate} />;
                      if (c.kind === 'NO_DATE') return <span className="text-[11px] text-amber-700 font-semibold">Chưa nhập ngày hết hạn</span>;
                      return <span className="text-[11px] text-rose-600 font-semibold">Chưa có HĐ</span>;
                    })()}
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex flex-wrap gap-1 max-w-[260px]">
                      {docs.length === 0 && <span className="text-slate-400 italic">Chưa có</span>}
                      {docs.map((d) => {
                        const left = daysUntil(d.expiryDate);
                        const cls =
                          left === null
                            ? 'bg-slate-100 text-slate-700'
                            : left < 0
                            ? 'bg-rose-100 text-rose-800'
                            : left <= 30
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800';
                        return (
                          <span key={d.id} className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${cls}`} title={`${labelOf(docTypes, d.type)}${d.expiryDate ? ` • hết hạn ${formatVnDate(d.expiryDate)}` : ''}`}>
                            {d.name || shortOf(docTypes, d.type)}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <button
                      type="button"
                      onClick={() => onOpen(p.key)}
                      className="px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-bold text-[11px] whitespace-nowrap cursor-pointer"
                    >
                      Mở hồ sơ
                    </button>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-slate-500">
                  Không có nhân sự phù hợp bộ lọc.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------
// 0.2 CẢNH BÁO HẾT HẠN
// ---------------------------------------------------------------------
interface ExpiryItem {
  person: HrPerson;
  kind: string; // "Hợp đồng lao động" hoặc tên giấy tờ
  isContract: boolean;
  number?: string;
  date: string;
  days: number;
}

const ExpiryView: React.FC<{ people: HrPerson[]; onOpen: (key: string) => void }> = ({ people, onOpen }) => {
  const docTypes = useDocTypes();
  const [threshold, setThreshold] = useState(30);
  const [kind, setKind] = useState<'ALL' | HrDocType>('ALL');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [show, setShow] = useState<'ALERT' | 'EXPIRED' | 'SOON'>('ALERT');

  const items = useMemo(() => {
    const out: ExpiryItem[] = [];
    for (const p of people) {
      if (!includeInactive && !p.active) continue;
      // HĐLĐ khai ở sheet 1.1 (giấy tờ HĐLĐ trong hồ sơ được tính ở vòng dưới)
      const c = contractInfo(p);
      if (c.kind === 'DATED' && !c.fromDoc && (kind === 'ALL' || kind === 'HDLD')) {
        const d = daysUntil(c.endDate);
        if (d !== null) out.push({ person: p, kind: c.label, isContract: true, number: c.number, date: c.endDate!, days: d });
      }
      for (const doc of p.profile?.documents || []) {
        if (kind !== 'ALL' && kind !== doc.type) continue;
        const d = daysUntil(doc.expiryDate);
        if (d === null || !doc.expiryDate) continue;
        out.push({ person: p, kind: doc.name || labelOf(docTypes, doc.type), isContract: doc.type === 'HDLD', number: doc.number, date: doc.expiryDate, days: d });
      }
    }
    return out.sort((a, b) => a.days - b.days);
  }, [people, kind, includeInactive, docTypes]);

  const expired = items.filter((i) => i.days < 0);
  const soon = items.filter((i) => i.days >= 0 && i.days <= threshold);
  const rows = show === 'EXPIRED' ? expired : show === 'SOON' ? soon : [...expired, ...soon];

  return (
    <div className="space-y-3">
      <div className="bg-gradient-to-r from-[#7f1d1d] to-[#b45309] text-white rounded-2xl p-4 shadow-md">
        <div className="text-lg font-black flex items-center gap-2">
          <BellRing className="w-5 h-5" /> 0.2 CẢNH BÁO HẾT HẠN
        </div>
        <p className="text-xs text-amber-100 mt-1 max-w-3xl">
          Hợp đồng lao động (lấy từ sheet 1.1) và giấy tờ trong hồ sơ nhân sự đã quá hạn hoặc sắp hết hạn. Gia hạn xong thì mở hồ sơ để cập nhật ngày hết hạn mới.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard label="Đã quá hạn" value={expired.length} tone={expired.length ? 'rose' : 'slate'} />
        <SummaryCard label={`Hết hạn trong ${threshold} ngày`} value={soon.length} tone={soon.length ? 'amber' : 'slate'} />
        <SummaryCard
          label="HĐLĐ cần gia hạn"
          value={[...expired, ...soon].filter((i) => i.isContract).length}
          sub="Quá hạn + sắp hết hạn"
          tone="sky"
        />
        <SummaryCard label="Người bị ảnh hưởng" value={new Set([...expired, ...soon].map((i) => i.person.key)).size} tone="slate" />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-xs flex flex-wrap items-center gap-2 text-xs">
        <div className="flex rounded-lg border border-slate-300 overflow-hidden">
          {([
            ['ALERT', 'Tất cả cảnh báo'],
            ['EXPIRED', 'Đã quá hạn'],
            ['SOON', 'Sắp hết hạn'],
          ] as const).map(([k, l]) => (
            <button
              key={k}
              type="button"
              onClick={() => setShow(k)}
              className={`px-3 py-1.5 font-bold cursor-pointer ${show === k ? 'bg-[#0f3d64] text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {l}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1 font-semibold text-slate-700">
          Báo trước
          <select className="px-2 py-1 rounded-md border border-slate-300" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>
            {[15, 30, 45, 60, 90].map((n) => (
              <option key={n} value={n}>
                {n} ngày
              </option>
            ))}
          </select>
        </label>
        <select className="px-2 py-1.5 rounded-md border border-slate-300" value={kind} onChange={(e) => setKind(e.target.value as any)}>
          <option value="ALL">Mọi loại giấy tờ</option>
          {docTypes.filter((t) => t.hasExpiry).map((t) => (
            <option key={t.code} value={t.code}>
              {t.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={includeInactive} onChange={(e) => setIncludeInactive(e.target.checked)} /> Gồm cả người đã nghỉ
        </label>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#0f3d64] text-white">
            <tr>
              <th className="px-2 py-2 text-left">Mức độ</th>
              <th className="px-2 py-2 text-left">Mã NV</th>
              <th className="px-2 py-2 text-left">Họ và tên</th>
              <th className="px-2 py-2 text-left">Loại</th>
              <th className="px-2 py-2 text-left">Bộ phận / Dự án</th>
              <th className="px-2 py-2 text-left">Giấy tờ / Hợp đồng</th>
              <th className="px-2 py-2 text-left">Số</th>
              <th className="px-2 py-2 text-left">Ngày hết hạn</th>
              <th className="px-2 py-2 text-left">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((it, i) => (
              <tr key={`${it.person.key}-${it.kind}-${i}`} className={`border-b border-slate-100 ${it.days < 0 ? 'bg-rose-50/60' : 'bg-amber-50/40'}`}>
                <td className="px-2 py-2">
                  {it.days < 0 ? (
                    <span className="inline-flex items-center gap-1 text-rose-700 font-black">
                      <XCircle className="w-3.5 h-3.5" /> Quá hạn
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-700 font-black">
                      <AlertTriangle className="w-3.5 h-3.5" /> Sắp hết hạn
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 font-mono font-bold">{it.person.code}</td>
                <td className="px-2 py-2 font-bold text-slate-900">{it.person.name}</td>
                <td className="px-2 py-2"><TypeBadge type={it.person.type} /></td>
                <td className="px-2 py-2 text-slate-700">{it.person.unit || '—'}</td>
                <td className="px-2 py-2 font-semibold text-slate-800">{it.kind}</td>
                <td className="px-2 py-2 font-mono text-slate-600">{it.number || '—'}</td>
                <td className="px-2 py-2"><ExpiryPill date={it.date} warnDays={threshold} /></td>
                <td className="px-2 py-2">
                  <button
                    type="button"
                    onClick={() => onOpen(it.person.key)}
                    className="px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-bold text-[11px] whitespace-nowrap cursor-pointer"
                  >
                    Mở hồ sơ
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-4 h-4 inline mr-1" /> Không có giấy tờ nào quá hạn hoặc sắp hết hạn.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------
// 0.3 KIỂM TRA VÀO DỰ ÁN
// ---------------------------------------------------------------------
type CheckState = 'OK' | 'WARN' | 'MISSING' | 'EXPIRED' | 'NA';

interface CheckCell {
  state: CheckState;
  text: string;
}

const checkPerson = (
  p: HrPerson,
  rule: ProjectRequirement,
  projectEnd: Date | null,
  docTypes: HrDocTypeDef[]
): { cells: Record<string, CheckCell>; pass: boolean; problems: string[] } => {
  const cells: Record<string, CheckCell> = {};
  const problems: string[] = [];
  const mustLast = rule.validUntilProjectEnd && projectEnd ? projectEnd : null;

  const judge = (label: string, date?: string): CheckCell => {
    const left = daysUntil(date);
    if (left === null) return { state: 'OK', text: 'Không thời hạn' };
    if (left < 0) {
      problems.push(`${label} đã hết hạn ${formatVnDate(date)}`);
      return { state: 'EXPIRED', text: `Hết hạn ${formatVnDate(date)}` };
    }
    const exp = parseAnyDate(date)!;
    if (mustLast && exp < mustLast) {
      problems.push(`${label} hết hạn ${formatVnDate(date)}, trước khi dự án kết thúc`);
      return { state: 'EXPIRED', text: `Hết hạn ${formatVnDate(date)} (trước khi xong dự án)` };
    }
    if (left <= 30) return { state: 'WARN', text: `Còn ${left} ngày (${formatVnDate(date)})` };
    return { state: 'OK', text: `Đến ${formatVnDate(date)}` };
  };

  for (const t of rule.docTypes.filter((x) => x !== 'HDLD')) {
    const doc = bestDocOfType(p.profile, t);
    const label = shortOf(docTypes, t);
    if (!doc) {
      problems.push(`Thiếu ${label}`);
      cells[t] = { state: 'MISSING', text: 'Chưa có' };
    } else {
      cells[t] = judge(label, doc.expiryDate);
    }
  }

  if (rule.requireContract) {
    const c = contractInfo(p);
    if (c.kind === 'NONE') {
      problems.push('Chưa có HĐLĐ');
      cells.CONTRACT = { state: 'MISSING', text: 'Chưa có HĐ' };
    } else if (c.kind === 'INDEFINITE') {
      cells.CONTRACT = { state: 'OK', text: 'Không thời hạn' };
    } else if (c.kind === 'NO_DATE') {
      cells.CONTRACT = { state: 'WARN', text: 'Chưa nhập ngày hết hạn' };
    } else {
      cells.CONTRACT = judge('HĐLĐ', c.endDate);
    }
  }

  if (!p.active) problems.unshift(p.statusText);
  return { cells, pass: problems.length === 0, problems };
};

const cellCls: Record<CheckState, string> = {
  OK: 'bg-emerald-50 text-emerald-800',
  WARN: 'bg-amber-50 text-amber-800',
  MISSING: 'bg-rose-50 text-rose-700',
  EXPIRED: 'bg-rose-100 text-rose-800',
  NA: 'bg-slate-50 text-slate-400',
};

interface ProjectCheckViewProps {
  people: HrPerson[];
  projects: Project[];
  rules: Record<string, ProjectRequirement>;
  onSaveRule: (rule: ProjectRequirement) => Promise<{ success: boolean; message: string; conflict?: boolean }>;
  onOpen: (key: string) => void;
  canEdit: boolean;
  onReload: () => void;
}

const ProjectCheckView: React.FC<ProjectCheckViewProps> = ({ people, projects, rules, onSaveRule, onOpen, canEdit, onReload }) => {
  const docTypes = useDocTypes();
  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => (a.status === 'IN_PROGRESS' ? -1 : 0) - (b.status === 'IN_PROGRESS' ? -1 : 0)),
    [projects]
  );
  const [projectId, setProjectId] = useState<string>(() => sortedProjects[0]?.id || '');
  const [scope, setScope] = useState<'ASSIGNED' | 'ALL'>('ASSIGNED');
  const [q, setQ] = useState('');
  const [resultFilter, setResultFilter] = useState<'ALL' | 'PASS' | 'FAIL'>('ALL');
  const [ruleDraft, setRuleDraft] = useState<ProjectRequirement | null>(null);
  const [ruleMsg, setRuleMsg] = useState<{ ok: boolean; text: string; conflict?: boolean } | null>(null);
  const [savingRule, setSavingRule] = useState(false);

  useEffect(() => {
    if (!projectId && sortedProjects[0]) setProjectId(sortedProjects[0].id);
  }, [sortedProjects, projectId]);

  const project = projects.find((p) => p.id === projectId);
  const savedRule = project ? rules[project.id] || defaultRequirement(project.id) : null;
  const rule = ruleDraft && project && ruleDraft.projectId === project.id ? ruleDraft : savedRule;
  const ruleKey = (r: ProjectRequirement) => JSON.stringify([[...r.docTypes].sort(), r.requireContract, r.validUntilProjectEnd]);
  const ruleDirty = Boolean(ruleDraft && savedRule && ruleKey(ruleDraft) !== ruleKey(savedRule));

  useEffect(() => {
    setRuleDraft(null);
    setRuleMsg(null);
  }, [projectId]);

  const editRule = (patch: Partial<ProjectRequirement>) => {
    if (!rule || !canEdit) return;
    setRuleDraft({ ...rule, ...patch });
    setRuleMsg(null);
  };

  const saveRule = async () => {
    if (!ruleDraft) return;
    setSavingRule(true);
    const res = await onSaveRule(ruleDraft);
    setSavingRule(false);
    setRuleMsg({ ok: res.success, text: res.message, conflict: res.conflict });
    if (res.success) setRuleDraft(null);
  };

  const projectEnd = project ? parseAnyDate(project.endDate) : null;
  const normalize = (s: string) => s.trim().toLowerCase();

  const candidates = project
    ? people.filter((p) => {
        if (q && !searchIncludes(`${p.code} ${p.name} ${p.roleText} ${p.idCard}`, q)) return false;
        if (scope === 'ASSIGNED') return p.active && p.type === 'SEASONAL' && normalize(p.project) === normalize(project.name);
        return p.active || Boolean(q);
      })
    : [];

  const results = candidates.map((p) => ({ person: p, ...checkPerson(p, rule!, projectEnd, docTypes) }));
  const shown = results.filter((r) => (resultFilter === 'PASS' ? r.pass : resultFilter === 'FAIL' ? !r.pass : true));
  const passCount = results.filter((r) => r.pass).length;

  const columns: Array<{ key: string; label: string }> = rule
    ? [
        ...rule.docTypes.filter((t) => t !== 'HDLD').map((t) => ({ key: t, label: shortOf(docTypes, t) })),
        ...(rule.requireContract ? [{ key: 'CONTRACT', label: 'HĐLĐ' }] : []),
      ]
    : [];

  return (
    <div className="space-y-3">
      <div className="bg-gradient-to-r from-[#064e3b] to-[#0f766e] text-white rounded-2xl p-4 shadow-md">
        <div className="text-lg font-black flex items-center gap-2">
          <ClipboardCheck className="w-5 h-5" /> 0.3 KIỂM TRA VÀO DỰ ÁN
        </div>
        <p className="text-xs text-emerald-100 mt-1 max-w-3xl">
          Chọn dự án, đặt các giấy tờ bắt buộc, rồi xem ai đủ điều kiện vào công trình và ai còn thiếu hoặc hết hạn giấy tờ.
        </p>
      </div>

      {projects.length === 0 ? (
        <div className="bg-white border border-amber-300 rounded-xl p-6 text-center text-sm text-amber-900 font-semibold">
          Chưa có dự án nào. Hãy thêm dự án ở sheet 3. Dự Án Công Trình trước.
        </div>
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs font-semibold text-slate-700 space-y-1 min-w-[260px]">
                <span>Dự án</span>
                <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  {sortedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} – {p.name}
                      {p.status === 'COMPLETED' ? ' (đã xong)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              {project && (
                <div className="text-xs text-slate-600 pb-1.5">
                  {project.location || '—'} • {project.startDate || '?'} → {project.endDate || '?'} • CHT: {project.managerName || '—'}
                </div>
              )}
            </div>

            {rule && (
              <div className="border border-emerald-200 bg-emerald-50/50 rounded-lg p-2.5 space-y-2">
                <div className="text-xs font-black text-emerald-900">
                  Yêu cầu hồ sơ của dự án này {!rules[rule.projectId] && <span className="font-semibold text-emerald-700">(đang dùng mặc định, chưa lưu)</span>}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {docTypes
                    .filter((t) => t.code !== 'HDLD')
                    .map((t) => (
                      <label key={t.code} className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={rule.docTypes.includes(t.code)}
                          onChange={(e) =>
                            editRule({ docTypes: e.target.checked ? [...rule.docTypes, t.code] : rule.docTypes.filter((x) => x !== t.code) })
                          }
                        />
                        {t.name}
                      </label>
                    ))}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1 border-t border-emerald-200">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input type="checkbox" disabled={!canEdit} checked={rule.requireContract} onChange={(e) => editRule({ requireContract: e.target.checked })} />
                    Phải có HĐLĐ còn hiệu lực (chính thức: theo sheet 1.1 • thời vụ: giấy tờ HĐLĐ)
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rule.validUntilProjectEnd}
                      disabled={!projectEnd || !canEdit}
                      onChange={(e) => editRule({ validUntilProjectEnd: e.target.checked })}
                    />
                    Giấy tờ phải còn hạn đến ngày kết thúc dự án{projectEnd ? ` (${formatVnDate(project?.endDate)})` : ' (dự án chưa có ngày kết thúc)'}
                  </label>
                </div>
                {(ruleDirty || ruleMsg) && (
                  <div className="flex items-center gap-2">
                    {ruleDirty && (
                      <button
                        type="button"
                        onClick={saveRule}
                        disabled={savingRule}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1 disabled:opacity-60 cursor-pointer"
                      >
                        {savingRule ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Lưu yêu cầu
                      </button>
                    )}
                    {ruleMsg && <span className={`text-xs font-semibold ${ruleMsg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{ruleMsg.text}</span>}
                    {ruleMsg?.conflict && (
                      <button
                        type="button"
                        onClick={() => {
                          setRuleDraft(null);
                          setRuleMsg(null);
                          onReload();
                        }}
                        className="px-2 py-1 rounded-md bg-amber-500 text-white text-xs font-bold cursor-pointer"
                      >
                        Tải lại
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <SummaryCard label="Được kiểm tra" value={results.length} tone="sky" />
            <SummaryCard label="Đủ điều kiện vào dự án" value={passCount} tone="emerald" />
            <SummaryCard label="Chưa đủ điều kiện" value={results.length - passCount} tone={results.length - passCount ? 'rose' : 'slate'} />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-xs flex flex-wrap items-center gap-2 text-xs">
            <div className="flex rounded-lg border border-slate-300 overflow-hidden">
              <button
                type="button"
                onClick={() => setScope('ASSIGNED')}
                className={`px-3 py-1.5 font-bold cursor-pointer ${scope === 'ASSIGNED' ? 'bg-[#0f3d64] text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                Thợ đang gán vào dự án này
              </button>
              <button
                type="button"
                onClick={() => setScope('ALL')}
                className={`px-3 py-1.5 font-bold cursor-pointer ${scope === 'ALL' ? 'bg-[#0f3d64] text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                Tất cả nhân sự đang làm
              </button>
            </div>
            <input className={`${filterCls} w-full max-w-xs`} placeholder="Tìm người cần kiểm tra (tên, mã, CCCD)..." value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="px-2 py-1.5 rounded-md border border-slate-300" value={resultFilter} onChange={(e) => setResultFilter(e.target.value as any)}>
              <option value="ALL">Mọi kết quả</option>
              <option value="PASS">Đủ điều kiện</option>
              <option value="FAIL">Chưa đủ điều kiện</option>
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#0f3d64] text-white">
                <tr>
                  <th className="px-2 py-2 text-left">Kết quả</th>
                  <th className="px-2 py-2 text-left">Mã NV</th>
                  <th className="px-2 py-2 text-left">Họ và tên</th>
                  <th className="px-2 py-2 text-left">Loại</th>
                  {columns.map((c) => (
                    <th key={c.key} className="px-2 py-2 text-left whitespace-nowrap">
                      {c.label}
                    </th>
                  ))}
                  <th className="px-2 py-2 text-left">Còn thiếu / Lý do</th>
                  <th className="px-2 py-2 text-left">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.person.key} className="border-b border-slate-100">
                    <td className="px-2 py-2">
                      {r.pass ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white font-black text-[10px] whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3" /> ĐỦ ĐIỀU KIỆN
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white font-black text-[10px] whitespace-nowrap">
                          <XCircle className="w-3 h-3" /> CHƯA ĐỦ
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 font-mono font-bold">{r.person.code}</td>
                    <td className="px-2 py-2">
                      <div className="font-bold text-slate-900">{r.person.name}</div>
                      <div className="text-[10px] text-slate-500">{r.person.roleText}</div>
                    </td>
                    <td className="px-2 py-2"><TypeBadge type={r.person.type} /></td>
                    {columns.map((c) => {
                      const cell = r.cells[c.key];
                      return (
                        <td key={c.key} className="px-1 py-1">
                          {cell && <div className={`px-1.5 py-1 rounded text-[10px] font-bold ${cellCls[cell.state]}`}>{cell.text}</div>}
                        </td>
                      );
                    })}
                    <td className="px-2 py-2 text-[11px] text-rose-700 font-semibold max-w-[260px]">{r.problems.join('; ') || <span className="text-emerald-700">—</span>}</td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() => onOpen(r.person.key)}
                        className="px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white font-bold text-[11px] whitespace-nowrap cursor-pointer"
                      >
                        Mở hồ sơ
                      </button>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={columns.length + 6} className="px-3 py-6 text-center text-slate-500">
                      {scope === 'ASSIGNED'
                        ? 'Chưa có thợ thời vụ đang làm nào được gán vào dự án này (cột Dự án ở sheet 2.1). Chọn "Tất cả nhân sự đang làm" hoặc tìm theo tên để kiểm tra người bất kỳ.'
                        : 'Không có nhân sự phù hợp.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
