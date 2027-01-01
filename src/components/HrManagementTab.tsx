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
  Camera,
  History,
  RotateCw,
  ImageIcon,
  X,
  XCircle,
  Settings,
} from 'lucide-react';
import { Employee, Project, SeasonalWorker } from '../types';
import {
  CORE_DOC_TYPES,
  FILE_SIDE_LABEL,
  HrFile,
  HrFileSide,
  PendingFile,
  driveThumbUrl,
  getDriveStatus,
  DriveStatus,
  driveFolderId,
  loadHrDriveFolder,
  saveHrDriveFolder,
  personFolderName,
  HrSettingsSource,
  prepareUpload,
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

export type HrSubTab = 'RECORDS' | 'EXPIRY' | 'PROJECT_CHECK' | 'SETTINGS';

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
/** Giấy tờ đang dùng (bỏ các bản cũ đã được gia hạn) */
const currentDocs = (profile?: HrProfile) => (profile?.documents || []).filter((d) => !d.replacedBy);

const bestDocOfType = (profile: HrProfile | undefined, type: HrDocType): HrDocument | undefined => {
  const docs = currentDocs(profile).filter((d) => d.type === type);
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
  doc?: HrDocument;
}
const contractInfo = (p: HrPerson): ContractInfo => {
  let sheet: ContractInfo | null = null;
  if (p.type === 'PERMANENT' && p.contractType) {
    if (isIndefiniteContract(p)) sheet = { kind: 'INDEFINITE', label: p.contractType, number: p.contractNumber, fromDoc: false };
    else if (parseAnyDate(p.contractEndDate)) sheet = { kind: 'DATED', endDate: p.contractEndDate, label: p.contractType, number: p.contractNumber, fromDoc: false };
    else sheet = { kind: 'NO_DATE', label: p.contractType, number: p.contractNumber, fromDoc: false };
  }
  const doc = bestDocOfType(p.profile, 'HDLD');
  const fromDoc: ContractInfo | null = doc
    ? doc.expiryDate
      ? { kind: 'DATED', endDate: doc.expiryDate, label: doc.name || 'Hợp đồng lao động', number: doc.number, fromDoc: true, doc }
      : { kind: 'INDEFINITE', label: doc.name || 'Hợp đồng lao động', number: doc.number, fromDoc: true, doc }
    : null;
  if (!sheet && !fromDoc) return { kind: 'NONE', label: 'Chưa có HĐLĐ', fromDoc: false };
  if (!sheet) return fromDoc!;
  if (!fromDoc) return sheet;
  // Có cả 2 (vd: đã gia hạn bằng HĐ mới trong hồ sơ): lấy bản còn hiệu lực lâu hơn
  const rank = (c: ContractInfo) =>
    c.kind === 'INDEFINITE' ? Number.POSITIVE_INFINITY : c.kind === 'DATED' ? parseAnyDate(c.endDate)!.getTime() : -1;
  return rank(fromDoc) >= rank(sheet) ? fromDoc : sheet;
};

/** Đã có giấy tờ loại này chưa (HĐLĐ của NV chính thức tính cả HĐ khai ở sheet 1.1) */
const hasDocOrContract = (p: HrPerson, t: HrDocType) =>
  t === 'HDLD' ? contractInfo(p).kind !== 'NONE' : currentDocs(p.profile).some((d) => d.type === t);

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
// ---------------------------------------------------------------------
// Ảnh / file đính kèm
// ---------------------------------------------------------------------
const FileThumb: React.FC<{ file: HrFile; onRemove?: () => void }> = ({ file, onRemove }) => {
  const thumb = driveThumbUrl(file);
  const [failed, setFailed] = useState(false);
  const isImage = (file.mimeType || '').startsWith('image/');
  return (
    <div className="relative w-28 shrink-0">
      <a
        href={file.driveUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="block w-28 h-20 rounded-lg border border-slate-300 bg-slate-100 overflow-hidden flex items-center justify-center"
        title={`${file.fileName || 'File'} (mở trên Google Drive)`}
      >
        {thumb && isImage && !failed ? (
          <img src={thumb} alt={FILE_SIDE_LABEL[file.side]} referrerPolicy="no-referrer" className="w-full h-full object-cover" onError={() => setFailed(true)} />
        ) : (
          <span className="flex flex-col items-center gap-1 text-[10px] text-slate-600 font-semibold">
            {isImage ? <ImageIcon className="w-7 h-7 text-slate-500" /> : <FileText className="w-7 h-7 text-slate-500" />}
            Mở trên Drive
          </span>
        )}
      </a>
      <div className="text-[10px] font-bold text-slate-600 text-center mt-0.5">{FILE_SIDE_LABEL[file.side]}</div>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer"
          title="Gỡ khỏi hồ sơ (file trên Drive vẫn giữ)"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};

const PendingThumb: React.FC<{ file: PendingFile; onRemove: () => void }> = ({ file, onRemove }) => (
  <div className="relative w-28 shrink-0">
    <div className="w-28 h-20 rounded-lg border-2 border-dashed border-sky-400 bg-sky-50 overflow-hidden flex items-center justify-center">
      {file.file.type.startsWith('image/') ? (
        <img src={file.previewUrl} alt="" className="w-full h-full object-cover" />
      ) : (
        <FileText className="w-8 h-8 text-sky-500" />
      )}
    </div>
    <div className="text-[10px] font-bold text-sky-700 text-center mt-0.5">{FILE_SIDE_LABEL[file.side]} • chờ lưu</div>
    <button
      type="button"
      onClick={onRemove}
      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer"
    >
      <X className="w-3 h-3" />
    </button>
  </div>
);

const addMonths = (iso: string, months: number) => {
  const d = parseAnyDate(iso)!;
  const r = new Date(d.getFullYear(), d.getMonth() + months, d.getDate());
  return `${r.getFullYear()}-${String(r.getMonth() + 1).padStart(2, '0')}-${String(r.getDate()).padStart(2, '0')}`;
};
const todayIso = () => {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
};

interface ProfileModalProps {
  person: HrPerson;
  canEdit: boolean;
  onClose: () => void;
  onSave: (profile: HrProfile) => Promise<{ success: boolean; message: string; conflict?: boolean; draft?: HrProfile }>;
  onReload: () => void;
  /** Mở hồ sơ để bổ sung ngay 1 loại giấy tờ */
  addType?: HrDocType;
  /** Mở hồ sơ để gia hạn ngay 1 giấy tờ */
  renewDocId?: string;
  /** Có tải ảnh lên được không (cần Supabase) */
  canUpload: boolean;
}

const ProfileModal: React.FC<ProfileModalProps> = ({ person, canEdit, onClose, onSave, onReload, addType, renewDocId, canUpload }) => {
  const docTypes = useDocTypes();
  const fileInput = React.useRef<HTMLInputElement>(null);
  const uploadTarget = React.useRef<{ docId: string; side: HrFileSide } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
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
        { id: newDocId(), type, number: type === 'CCCD' ? person.idCard || undefined : undefined, files: [] },
      ],
    }));

  /** Gia hạn: thêm bản mới, bản cũ chuyển vào lịch sử khi lưu */
  const renewDoc = (old: HrDocument) => {
    const def = docTypes.find((t) => t.code === old.type);
    const issue = todayIso();
    setDraft((p) => ({
      ...p,
      documents: [
        ...p.documents,
        {
          id: newDocId(),
          type: old.type,
          name: old.name,
          number: old.type === 'CCCD' ? old.number : undefined,
          issuedBy: old.issuedBy,
          issueDate: issue,
          expiryDate: def?.defaultValidityMonths ? addMonths(issue, def.defaultValidityMonths) : undefined,
          replacesId: old.id,
          files: [],
        },
      ],
    }));
  };

  /** Gia hạn HĐLĐ đang khai ở sheet 1.1: thêm HĐ mới vào hồ sơ */
  const renewSheetContract = () =>
    setDraft((p) => ({
      ...p,
      documents: [
        ...p.documents,
        { id: newDocId(), type: 'HDLD', name: 'Hợp đồng lao động (gia hạn)', issueDate: todayIso(), files: [] },
      ],
    }));

  // Mở từ nút "Bổ sung" / "Gia hạn" ở bảng (chỉ chạy 1 lần, kể cả khi React chạy effect 2 lần ở chế độ dev)
  const autoActionDone = React.useRef(false);
  useEffect(() => {
    if (!canEdit || autoActionDone.current) return;
    autoActionDone.current = true;
    if (renewDocId) {
      if (renewDocId === '__SHEET_CONTRACT__') renewSheetContract();
      else {
        const old = draft.documents.find((d) => d.id === renewDocId);
        if (old) renewDoc(old);
      }
    } else if (addType && !currentDocs(draft).some((d) => d.type === addType)) addDoc(addType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickFile = (docId: string, side: HrFileSide) => {
    uploadTarget.current = { docId, side };
    fileInput.current?.click();
  };

  const onFilesChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = uploadTarget.current;
    const files: File[] = Array.from(e.target.files || []);
    e.target.value = '';
    if (!target || files.length === 0) return;
    await addFiles(target.docId, target.side, files);
  };

  /** Kéo thả file vào 1 giấy tờ: CCCD tự điền mặt trước rồi mặt sau */
  const onDropFiles = async (e: React.DragEvent, doc: HrDocument) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canEdit || !canUpload) return;
    const files: File[] = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    if (doc.type === 'CCCD') {
      const taken = new Set([...doc.files, ...(doc.pendingFiles || [])].map((f) => f.side));
      for (const f of files) {
        const side: HrFileSide = !taken.has('FRONT') ? 'FRONT' : !taken.has('BACK') ? 'BACK' : 'PAGE';
        taken.add(side);
        await addFiles(doc.id, side, [f]);
      }
    } else await addFiles(doc.id, 'PAGE', files);
  };

  const addFiles = async (docId: string, side: HrFileSide, files: File[]) => {
    const target = { docId, side };
    for (const f of files) {
      const prepared = await prepareUpload(f);
      if ('error' in prepared) {
        setMsg({ ok: false, text: `${f.name}: ${prepared.error}` });
        continue;
      }
      const pending: PendingFile = {
        id: `hrfile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        side: target.side,
        file: prepared.blob,
        fileName: prepared.name,
        previewUrl: URL.createObjectURL(prepared.blob),
      };
      setDraft((p) => ({
        ...p,
        documents: p.documents.map((d) => (d.id === target.docId ? { ...d, pendingFiles: [...(d.pendingFiles || []), pending] } : d)),
      }));
    }
  };

  const replacingIds = new Set(draft.documents.map((d) => d.replacesId).filter(Boolean) as string[]);
  const activeDocs = draft.documents.filter((d) => !d.replacedBy && !replacingIds.has(d.id));
  const historyDocs = draft.documents.filter((d) => d.replacedBy || replacingIds.has(d.id));
  const sheetContract = person.type === 'PERMANENT' && person.contractType && !isIndefiniteContract(person) ? person.contractEndDate : undefined;
  const sheetContractLeft = daysUntil(sheetContract);

  const missingCommon = CORE_DOC_TYPES.filter((t) => !hasDocOrContract({ ...person, profile: draft }, t));

  const submit = async () => {
    const toSave: HrProfile = { ...draft, personCode: person.code, personName: person.name };
    const empty = toSave.documents.find(
      (d) => !d.version && !d.number && !d.expiryDate && !d.issueDate && !d.fileUrl && !(d.pendingFiles || []).length && !d.name
    );
    if (empty) {
      setMsg({ ok: false, text: `${shortOf(docTypes, empty.type)}: hãy nhập ít nhất số giấy tờ, ngày hết hạn hoặc ảnh, hoặc bấm thùng rác để bỏ.` });
      return;
    }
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
    if (res.draft) setDraft(res.draft);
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
                <FileText className="w-4 h-4" /> Giấy tờ & chứng chỉ ({activeDocs.length})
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
            {sheetContract && sheetContractLeft !== null && sheetContractLeft <= 30 && person.active && (
              <div className="text-[11px] bg-rose-50 border border-rose-300 text-rose-800 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center gap-2">
                <span>
                  HĐLĐ ở sheet 1.1 {sheetContractLeft < 0 ? 'đã hết hạn' : 'sắp hết hạn'} ngày {formatVnDate(sheetContract)}.
                </span>
                {canEdit && !draft.documents.some((d) => d.type === 'HDLD' && !d.version) && (
                  <button type="button" onClick={renewSheetContract} className="px-2 py-0.5 rounded bg-rose-600 text-white font-bold cursor-pointer">
                    Gia hạn (thêm HĐ mới)
                  </button>
                )}
              </div>
            )}
            {activeDocs.length === 0 ? (
              <div className="text-xs text-slate-500 italic border border-dashed border-slate-300 rounded-lg p-4 text-center">
                Chưa có giấy tờ nào. Bấm các nút phía trên để thêm.
              </div>
            ) : (
              <div className="space-y-2">
                {activeDocs.map((d) => {
                  const def = docTypes.find((x) => x.code === d.type);
                  const left = daysUntil(d.expiryDate);
                  const expired = left !== null && left < 0;
                  const soon = left !== null && left >= 0 && left <= 30;
                  const isNewRenewal = Boolean(d.replacesId);
                  const sides: HrFileSide[] = d.type === 'CCCD' ? ['FRONT', 'BACK'] : ['PAGE'];
                  return (
                    <div
                      key={d.id}
                      onDragOver={(e) => {
                        if (canEdit && canUpload) e.preventDefault();
                      }}
                      onDrop={(e) => void onDropFiles(e, d)}
                      className={`border rounded-xl p-2.5 ${
                        expired && person.active
                          ? 'border-rose-400 bg-rose-50'
                          : isNewRenewal
                          ? 'border-emerald-400 bg-emerald-50/50'
                          : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <select
                            disabled={!canEdit || Boolean(d.version) || isNewRenewal}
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
                          {isNewRenewal && <span className="text-[10px] font-black text-emerald-700">BẢN GIA HẠN MỚI</span>}
                        </div>
                        <div className="flex items-center gap-1">
                          {canEdit && d.version && (expired || soon) && person.active && (
                            <button
                              type="button"
                              onClick={() => renewDoc(d)}
                              className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCw className="w-3 h-3" /> Gia hạn
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setDraft((p) => ({ ...p, documents: p.documents.filter((x) => x.id !== d.id) }))}
                              className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              title={isNewRenewal ? 'Bỏ bản gia hạn này' : 'Xóa giấy tờ này'}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                        <input
                          disabled={!canEdit}
                          className={`${inputCls} md:col-span-2`}
                          placeholder="Tên cụ thể (vd: Thẻ AT nhóm 3)"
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
                            className={`${inputCls} ${expired && person.active ? 'border-rose-500 text-rose-700 font-bold' : ''}`}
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
                            placeholder="Hoặc dán link file trên Google Drive / OneDrive"
                            value={d.fileUrl || ''}
                            onChange={(e) => setDoc(d.id, { fileUrl: e.target.value || undefined })}
                          />
                          {d.fileUrl && /^https?:\/\//i.test(d.fileUrl) && (
                            <a href={d.fileUrl} target="_blank" rel="noopener noreferrer" className="p-1.5 text-sky-700 hover:bg-sky-50 rounded shrink-0" title="Mở link">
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

                      {/* Ảnh / file đính kèm */}
                      <div className="mt-2 flex flex-wrap items-start gap-2">
                        {d.files.map((f) => (
                          <FileThumb
                            key={f.id}
                            file={f}
                            onRemove={canEdit ? () => setDoc(d.id, { files: d.files.filter((x) => x.id !== f.id) }) : undefined}
                          />
                        ))}
                        {(d.pendingFiles || []).map((f) => (
                          <PendingThumb
                            key={f.id}
                            file={f}
                            onRemove={() => setDoc(d.id, { pendingFiles: (d.pendingFiles || []).filter((x) => x.id !== f.id) })}
                          />
                        ))}
                        {canEdit &&
                          (canUpload ? (
                            sides.map((side) => {
                              const has = d.files.some((f) => f.side === side) || (d.pendingFiles || []).some((f) => f.side === side);
                              if (side !== 'PAGE' && has) return null;
                              return (
                                <button
                                  key={side}
                                  type="button"
                                  onClick={() => pickFile(d.id, side)}
                                  className="w-28 h-20 rounded-lg border-2 border-dashed border-slate-300 hover:border-sky-400 hover:bg-sky-50 text-slate-500 hover:text-sky-700 flex flex-col items-center justify-center gap-1 text-[10px] font-bold cursor-pointer"
                                >
                                  {side === 'PAGE' ? <ImageIcon className="w-5 h-5" /> : <Camera className="w-5 h-5" />}
                                  {side === 'PAGE' ? 'Kéo thả / chọn file' : `Ảnh ${FILE_SIDE_LABEL[side].toLowerCase()}`}
                                </button>
                              );
                            })
                          ) : (
                            <span className="text-[10px] text-slate-500 italic self-center max-w-md">
                              Chưa cài lưu file vào Google Drive: vào mục 0.4 Cài Đặt Lưu Hồ Sơ để dán link thư mục. Tạm thời dán link Drive ở ô trên.
                            </span>
                          ))}
                      </div>
                      {d.type === 'CCCD' && canEdit && canUpload && (d.files.length + (d.pendingFiles || []).length) < 2 && (
                        <div className="text-[10px] text-amber-700 mt-1">CCCD cần đủ ảnh mặt trước và mặt sau.</div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {historyDocs.length > 0 && (
              <div className="border border-slate-200 rounded-xl">
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="w-full px-3 py-2 text-xs font-bold text-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" /> Lịch sử gia hạn ({historyDocs.length} bản cũ) {showHistory ? '▲' : '▼'}
                </button>
                {showHistory && (
                  <div className="px-3 pb-3 space-y-2">
                    {historyDocs.map((d) => (
                      <div key={d.id} className="text-xs bg-slate-50 border border-slate-200 rounded-lg p-2">
                        <div className="font-bold text-slate-700">
                          {d.name || labelOf(docTypes, d.type)} {d.number ? `• Số ${d.number}` : ''}
                          <span className="font-normal text-slate-500">
                            {' '}
                            • {d.issueDate ? `cấp ${formatVnDate(d.issueDate)}` : ''} {d.expiryDate ? `• hết hạn ${formatVnDate(d.expiryDate)}` : ''}
                            {!d.replacedBy && ' • sẽ chuyển vào lịch sử khi lưu'}
                          </span>
                        </div>
                        {d.files.length > 0 && (
                          <div className="flex flex-wrap gap-2 mt-1">
                            {d.files.map((f) => (
                              <FileThumb key={f.id} file={f} />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <input ref={fileInput} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={onFilesChosen} />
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
  canViewSub?: (sub: HrSubTab) => boolean;
  /** Tên đăng nhập người đang sửa (ghi vào cột updated_by) */
  currentUsername: string;
}

export const HrManagementTab: React.FC<HrManagementTabProps> = ({
  employees,
  seasonalWorkers,
  projects,
  subTab,
  onSelectSubTab,
  canViewSub = (_sub: HrSubTab) => true,
  currentUsername,
}) => {
  const [store, setStore] = useState<HrStore>(() => loadCachedHrStore());
  const [mode, setMode] = useState<HrMode>('local');
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ key: string; addType?: HrDocType; renewDocId?: string } | null>(null);
  const openPersonKey = opened?.key || null;
  const setOpenPersonKey = (key: string | null, opts?: { addType?: HrDocType; renewDocId?: string }) =>
    setOpened(key ? { key, ...opts } : null);
  const [drive, setDrive] = useState<DriveStatus>({ enabled: false, hasFolder: false, reachable: false });
  // Link thư mục Drive đặt ở mục 0.4 (bảng hr_settings)
  const [driveFolder, setDriveFolder] = useState('');
  const [folderSource, setFolderSource] = useState<HrSettingsSource>('local');
  const reloadDriveFolder = async () => {
    const r = await loadHrDriveFolder();
    setDriveFolder(r.value);
    setFolderSource(r.source);
  };
  useEffect(() => {
    void getDriveStatus().then(setDrive);
    void reloadDriveFolder();
    const onCfgChanged = () => void reloadDriveFolder();
    window.addEventListener('pncons-supabase-config-changed', onCfgChanged);
    return () => window.removeEventListener('pncons-supabase-config-changed', onCfgChanged);
  }, []);
  const hasDriveFolder = Boolean(drive.fixedFolder || driveFolderId(driveFolder));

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
    { id: 'SETTINGS', label: '0.4 Cài Đặt Lưu Hồ Sơ', icon: Settings },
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

      {subTab === 'SETTINGS' && canViewSub('SETTINGS') && (
        <SettingsView
          drive={drive}
          folder={driveFolder}
          source={folderSource}
          samplePerson={people[0]}
          canEdit={loaded && mode !== 'offline'}
          currentUsername={currentUsername}
          onSaved={(v) => setDriveFolder(v)}
          onReload={() => {
            void reloadDriveFolder();
            void getDriveStatus().then(setDrive);
          }}
        />
      )}

      {openPerson && (
        <ProfileModal
          person={openPerson}
          key={`${opened?.key}-${opened?.addType || ''}-${opened?.renewDocId || ''}`}
          addType={opened?.addType}
          renewDocId={opened?.renewDocId}
          canUpload={drive.enabled && hasDriveFolder}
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
type OpenFn = (key: string, opts?: { addType?: HrDocType; renewDocId?: string }) => void;

/** Ô trạng thái 1 loại giấy tờ của 1 người trong bảng 0.1 */
const DocCell: React.FC<{ p: HrPerson; type: HrDocType; onOpen: OpenFn }> = ({ p, type, onOpen }) => {
  let date: string | undefined;
  let has = false;
  let docId: string | undefined;
  let sheetContract = false;
  if (type === 'HDLD') {
    const c = contractInfo(p);
    has = c.kind !== 'NONE';
    date = c.kind === 'DATED' ? c.endDate : undefined;
    docId = c.doc?.id;
    sheetContract = has && !c.fromDoc;
    if (c.kind === 'NO_DATE') {
      return (
        <button type="button" onClick={() => onOpen(p.key)} className="w-full text-left px-1.5 py-1 rounded bg-amber-50 text-amber-800 text-[10px] font-bold cursor-pointer">
          Có HĐ • chưa nhập ngày hết hạn
        </button>
      );
    }
  } else {
    const d = bestDocOfType(p.profile, type);
    has = Boolean(d);
    date = d?.expiryDate;
    docId = d?.id;
  }
  const filesCount =
    type === 'HDLD' && sheetContract ? 0 : (p.profile?.documents.find((d) => d.id === docId)?.files.length || 0);

  if (!has) {
    return (
      <button
        type="button"
        onClick={() => onOpen(p.key, { addType: type })}
        className="w-full px-1.5 py-1 rounded border border-dashed border-slate-300 text-slate-400 hover:text-violet-700 hover:border-violet-400 text-[10px] font-bold cursor-pointer"
      >
        + Bổ sung
      </button>
    );
  }
  const left = daysUntil(date);
  if (left === null) {
    return (
      <button type="button" onClick={() => onOpen(p.key)} className="w-full text-left px-1.5 py-1 rounded bg-emerald-50 text-emerald-800 text-[10px] font-bold cursor-pointer">
        ✓ Không thời hạn{filesCount ? ` • ${filesCount} file` : ''}
      </button>
    );
  }
  if (left < 0 && !p.active) {
    return (
      <div className="px-1.5 py-1 rounded bg-slate-100 text-slate-400 text-[10px] font-semibold line-through" title="Người này đã nghỉ, không cần gia hạn">
        Hết hạn {formatVnDate(date)}
      </div>
    );
  }
  if (left < 0 || left <= 30) {
    const expired = left < 0;
    return (
      <div className={`rounded px-1.5 py-1 text-[10px] font-black ${expired ? 'bg-rose-600 text-white shadow-sm' : 'bg-amber-100 text-amber-900 border border-amber-300'}`}>
        <div>{expired ? `HẾT HẠN ${formatVnDate(date)}` : `Còn ${left} ngày (${formatVnDate(date)})`}</div>
        <button
          type="button"
          onClick={() => onOpen(p.key, { renewDocId: sheetContract ? '__SHEET_CONTRACT__' : docId })}
          className={`mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-black flex items-center gap-1 cursor-pointer ${expired ? 'bg-white text-rose-700' : 'bg-amber-600 text-white'}`}
        >
          <RotateCw className="w-3 h-3" /> Gia hạn
        </button>
      </div>
    );
  }
  return (
    <button type="button" onClick={() => onOpen(p.key)} className="w-full text-left px-1.5 py-1 rounded bg-emerald-50 text-emerald-800 text-[10px] font-bold cursor-pointer">
      ✓ Đến {formatVnDate(date)}
      {filesCount ? <span className="font-semibold text-emerald-600"> • {filesCount} file</span> : null}
    </button>
  );
};

/** Người này có giấy tờ hết hạn cần gia hạn không (chỉ tính người còn làm) */
const expiredTypes = (p: HrPerson, types: HrDocType[]) =>
  !p.active
    ? []
    : types.filter((t) => {
        if (t === 'HDLD') {
          const c = contractInfo(p);
          return c.kind === 'DATED' && (daysUntil(c.endDate) ?? 1) < 0;
        }
        const d = bestDocOfType(p.profile, t);
        return Boolean(d?.expiryDate) && (daysUntil(d!.expiryDate) ?? 1) < 0;
      });

const RecordsView: React.FC<{ people: HrPerson[]; onOpen: OpenFn }> = ({ people, onOpen }) => {
  const docTypes = useDocTypes();
  const [q, setQ] = useState('');
  const [type, setType] = useState<'ALL' | HrPersonType>('ALL');
  const [status, setStatus] = useState<'ACTIVE' | 'ALL' | 'INACTIVE'>('ACTIVE');
  const [docFilter, setDocFilter] = useState<'ALL' | 'MISSING' | 'HAS_EXPIRED'>('ALL');

  // Cột: mọi loại giấy tờ trừ "Khác" / "Chứng chỉ nghề khác" (gộp vào cột Khác)
  const columns = docTypes.filter((t) => t.code !== 'KHAC' && t.code !== 'CHUNG_CHI_NGHE');
  const columnCodes = columns.map((c) => c.code);
  const core = CORE_DOC_TYPES;
  const coreText = core.map((t) => shortOf(docTypes, t)).join(' • ');

  const rows = people.filter((p) => {
    if (type !== 'ALL' && p.type !== type) return false;
    if (status === 'ACTIVE' && !p.active) return false;
    if (status === 'INACTIVE' && p.active) return false;
    if (q && !searchIncludes(`${p.code} ${p.name} ${p.roleText} ${p.unit} ${p.idCard} ${p.phone}`, q)) return false;
    if (docFilter === 'MISSING' && core.every((t) => hasDocOrContract(p, t))) return false;
    if (docFilter === 'HAS_EXPIRED' && expiredTypes(p, docTypes.map((t) => t.code)).length === 0) return false;
    return true;
  });

  const active = people.filter((p) => p.active);
  const complete = active.filter((p) => core.every((t) => hasDocOrContract(p, t))).length;
  const needRenew = active.filter((p) => expiredTypes(p, docTypes.map((t) => t.code)).length > 0).length;

  return (
    <div className="space-y-3">
      <div className="bg-gradient-to-r from-[#2e1065] to-[#4c1d95] text-white rounded-2xl p-4 shadow-md">
        <div className="text-lg font-black flex items-center gap-2">
          <FolderOpen className="w-5 h-5" /> 0.1 HỒ SƠ NHÂN SỰ
        </div>
        <p className="text-xs text-violet-100 mt-1 max-w-3xl">
          Nhân viên chính thức và thời vụ tự có tên ở đây. Bấm "+ Bổ sung" để thêm giấy tờ và kéo thả ảnh (CCCD mặt trước + mặt sau, HĐLĐ, khám sức khỏe, thẻ an toàn...). Ảnh được lưu vào thư mục riêng của từng người trên Google Drive. Giấy tờ hết hạn hiện màu đỏ, bấm "Gia hạn" để nhập giấy tờ mới.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard label="Nhân sự đang làm" value={active.length} sub={`${active.filter((p) => p.type === 'PERMANENT').length} chính thức • ${active.filter((p) => p.type === 'SEASONAL').length} thời vụ`} tone="sky" />
        <SummaryCard label="Đủ giấy tờ cơ bản" value={`${complete}/${active.length}`} sub={coreText} tone="emerald" />
        <SummaryCard label="Thiếu giấy tờ cơ bản" value={active.length - complete} tone={active.length - complete > 0 ? 'amber' : 'slate'} />
        <SummaryCard label="Cần gia hạn (đã hết hạn)" value={needRenew} sub="Người còn làm có giấy tờ hết hạn" tone={needRenew ? 'rose' : 'slate'} />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-2.5 shadow-xs flex flex-wrap items-center gap-2">
        <input className={`${filterCls} w-full max-w-xs`} placeholder="Tìm họ tên, mã NV, CCCD, SĐT..." value={q} onChange={(e) => setQ(e.target.value)} />
        <select className={filterCls} value={type} onChange={(e) => setType(e.target.value as any)}>
          <option value="ALL">Chính thức + Thời vụ</option>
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
          <option value="HAS_EXPIRED">Có giấy tờ hết hạn (cần gia hạn)</option>
          <option value="MISSING">Thiếu giấy tờ cơ bản</option>
        </select>
        <span className="text-xs text-slate-500">{rows.length} người</span>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-[#0f3d64] text-white">
            <tr>
              <th className="px-2 py-2 text-left">STT</th>
              <th className="px-2 py-2 text-left min-w-[180px]">Nhân sự</th>
              {columns.map((c) => (
                <th key={c.code} className="px-1.5 py-2 text-left min-w-[118px]" title={c.name}>
                  {c.short}
                </th>
              ))}
              <th className="px-1.5 py-2 text-left min-w-[90px]">Khác</th>
              <th className="px-2 py-2 text-left">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => {
              const exp = expiredTypes(p, docTypes.map((t) => t.code));
              const others = currentDocs(p.profile).filter((d) => !columnCodes.includes(d.type));
              return (
                <tr key={p.key} className={`border-b border-slate-100 align-top ${exp.length ? 'bg-rose-50/70' : 'hover:bg-violet-50/40'}`}>
                  <td className={`px-2 py-2 text-slate-500 ${exp.length ? 'border-l-4 border-rose-500' : 'border-l-4 border-transparent'}`}>{i + 1}</td>
                  <td className="px-2 py-2">
                    <div className="font-bold text-slate-900">{p.name}</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="font-mono text-[10px] text-slate-600">{p.code}</span>
                      <TypeBadge type={p.type} />
                    </div>
                    <div className="text-[10px] text-slate-500 truncate max-w-[200px]">{p.roleText || '—'} • {p.unit || '—'}</div>
                    <div className={`text-[10px] ${p.active ? 'text-emerald-700' : 'text-slate-400'}`}>{p.statusText}</div>
                  </td>
                  {columns.map((c) => (
                    <td key={c.code} className="px-1 py-1.5">
                      <DocCell p={p} type={c.code} onOpen={onOpen} />
                    </td>
                  ))}
                  <td className="px-1 py-1.5">
                    {others.length === 0 ? (
                      <span className="text-slate-300">—</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {others.map((d) => {
                          const left = daysUntil(d.expiryDate);
                          const red = left !== null && left < 0 && p.active;
                          return (
                            <span key={d.id} className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${red ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'}`} title={labelOf(docTypes, d.type)}>
                              {d.name || shortOf(docTypes, d.type)}
                            </span>
                          );
                        })}
                      </div>
                    )}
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
                <td colSpan={columns.length + 4} className="px-3 py-6 text-center text-slate-500">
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
  docId?: string; // trống = HĐLĐ khai ở sheet 1.1
  number?: string;
  date: string;
  days: number;
}

const ExpiryView: React.FC<{ people: HrPerson[]; onOpen: (key: string, opts?: { addType?: HrDocType; renewDocId?: string }) => void }> = ({ people, onOpen }) => {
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
      for (const doc of currentDocs(p.profile)) {
        if (kind !== 'ALL' && kind !== doc.type) continue;
        const d = daysUntil(doc.expiryDate);
        if (d === null || !doc.expiryDate) continue;
        out.push({ person: p, kind: doc.name || labelOf(docTypes, doc.type), isContract: doc.type === 'HDLD', docId: doc.id, number: doc.number, date: doc.expiryDate, days: d });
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
                    onClick={() => onOpen(it.person.key, it.person.active ? { renewDocId: it.docId || '__SHEET_CONTRACT__' } : undefined)}
                    className={`px-2.5 py-1 rounded-md text-white font-bold text-[11px] whitespace-nowrap cursor-pointer flex items-center gap-1 ${
                      it.person.active ? 'bg-rose-600 hover:bg-rose-700' : 'bg-violet-600 hover:bg-violet-700'
                    }`}
                  >
                    {it.person.active ? (
                      <>
                        <RotateCw className="w-3 h-3" /> Gia hạn
                      </>
                    ) : (
                      'Mở hồ sơ'
                    )}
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
  onOpen: (key: string, opts?: { addType?: HrDocType; renewDocId?: string }) => void;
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

// ---------------------------------------------------------------------
// 0.4 CÀI ĐẶT LƯU HỒ SƠ (link thư mục Google Drive)
// ---------------------------------------------------------------------
const SettingsView: React.FC<{
  drive: DriveStatus;
  folder: string;
  source: HrSettingsSource;
  samplePerson?: HrPerson;
  canEdit: boolean;
  currentUsername: string;
  onSaved: (v: string) => void;
  onReload: () => void;
}> = ({ drive, folder, source, samplePerson, canEdit, currentUsername, onSaved, onReload }) => {
  const [value, setValue] = useState(folder);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setValue(folder), [folder]);

  const locked = Boolean(drive.fixedFolder);
  const shown = locked ? drive.fixedFolder || '' : value;
  const wrong = Boolean(shown.trim()) && !driveFolderId(shown);
  const dirty = !locked && value.trim() !== folder.trim();
  const openUrl = driveFolderId(shown) ? `https://drive.google.com/drive/folders/${driveFolderId(shown)}` : '';
  const sample = samplePerson
    ? personFolderName(samplePerson.type, samplePerson.code, samplePerson.name)
    : '1. TRẦN ANH MINH';

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await saveHrDriveFolder(value, currentUsername);
    setBusy(false);
    if (r.ok === false) {
      setMsg({ ok: false, text: r.error });
      return;
    }
    onSaved(value.trim());
    setMsg({
      ok: true,
      text: r.source === 'cloud' ? 'Đã lưu cài đặt lên Supabase: mọi máy dùng chung link này.' : 'Đã lưu cài đặt trên máy này (chưa kết nối Supabase).',
    });
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs">
        <div className="px-4 py-3 border-b border-slate-100 flex items-start gap-2">
          <Settings className="w-5 h-5 text-sky-600 mt-0.5 shrink-0" />
          <div>
            <div className="font-black text-slate-800 uppercase">Cài đặt: thư mục lưu hồ sơ</div>
            <div className="text-xs text-slate-500">
              Ảnh CCCD, hợp đồng, giấy khám sức khỏe, thẻ an toàn, chứng chỉ thả vào app được lưu thẳng vào thư mục Google Drive dưới đây. App
              không lưu file trên Supabase, chỉ giữ link.
            </div>
          </div>
        </div>
        <div className="p-4 space-y-2">
          <label className="text-sm font-bold text-slate-700 flex flex-wrap items-center gap-1">
            <FolderOpen className="w-4 h-4 text-slate-500" /> Đường link thư mục Hồ Sơ Nhân Sự
            <span className="font-normal text-slate-400">
              · Mỗi nhân viên tự có 1 thư mục con, đặt tên kiểu <b className="text-slate-600">{sample}</b>
            </span>
          </label>
          <div className="flex gap-2">
            <input
              value={shown}
              onChange={(e) => {
                setValue(e.target.value);
                setMsg(null);
              }}
              disabled={locked || !canEdit}
              placeholder="https://drive.google.com/drive/folders/..."
              className="flex-1 min-w-0 px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-sky-300 disabled:bg-slate-50 disabled:text-slate-500"
            />
            <a
              href={openUrl || undefined}
              target="_blank"
              rel="noreferrer"
              aria-disabled={!openUrl}
              className={`px-3 py-2 rounded-lg border text-sm font-bold flex items-center gap-1 ${
                openUrl ? 'border-sky-200 text-sky-700 bg-sky-50 hover:bg-sky-100' : 'border-slate-200 text-slate-400 pointer-events-none'
              }`}
            >
              <ExternalLink className="w-4 h-4" /> Mở
            </a>
          </div>
          {wrong && (
            <p className="text-xs text-amber-700">
              Đây không phải link thư mục Google Drive (dạng drive.google.com/drive/folders/...): app không lưu file vào đây được.
            </p>
          )}
          {locked && (
            <p className="text-xs text-slate-500">Link này đang đặt bằng biến GOOGLE_DRIVE_HR_FOLDER trên Vercel. Muốn đổi ngay trong app thì xóa biến đó rồi Redeploy.</p>
          )}
          {source === 'missing_table' && !locked && (
            <p className="text-xs text-amber-700">
              Supabase chưa có bảng cài đặt: chạy file <b>supabase_hr_settings.sql</b> trong SQL Editor (1 lần) rồi bấm Lưu cài đặt.
            </p>
          )}
          {!canEdit && !locked && <p className="text-xs text-amber-700">Đang không tải được Supabase nên chưa lưu được cài đặt.</p>}
          {msg && <p className={`text-xs font-semibold ${msg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{msg.text}</p>}
          {!locked && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void save()}
                disabled={!canEdit || busy || !dirty || wrong}
                className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold flex items-center gap-1.5 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer disabled:cursor-default"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Lưu cài đặt
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs px-4 py-3 text-sm">
        <div className="font-bold flex items-center gap-2">
          {!drive.reachable ? (
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          ) : drive.enabled ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-600" />
          )}
          Script Google Drive:{' '}
          {!drive.reachable
            ? 'không kiểm tra được (app đang chạy nơi không có máy chủ /api/hr-drive)'
            : drive.enabled
              ? 'đã cài, app lưu file lên Drive được'
              : 'chưa cài, chưa lưu file được'}
          <button type="button" onClick={onReload} className="ml-auto text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Kiểm tra lại
          </button>
        </div>
        <div className="text-slate-600 mt-1 text-xs sm:text-sm">
          App gửi file lên Drive qua script Google dùng chung với app Mua Hàng (tài khoản chạy script phải có quyền sửa thư mục ở trên). Chỉ
          cần thêm 2 biến <code className="px-1 bg-slate-100 rounded">GOOGLE_DRIVE_SCRIPT_URL</code> và{' '}
          <code className="px-1 bg-slate-100 rounded">GOOGLE_DRIVE_SCRIPT_SECRET</code> (chép y nguyên từ app Mua Hàng) trên Vercel rồi
          Redeploy.
        </div>
      </div>
    </div>
  );
};
