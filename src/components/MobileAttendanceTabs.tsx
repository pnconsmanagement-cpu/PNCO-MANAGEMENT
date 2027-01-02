import React, { useEffect, useState } from 'react';
import { Building2, CalendarCheck, LayoutGrid, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { SeasonalWorker } from '../types';
import {
  CccdSide,
  HrPersonType,
  loadSafetyDocs,
  SafetyDoc,
  SafetyDocsResult,
  viewCccd,
  viewCccdImage,
} from '../services/hrRecordsService';

export type MobileTab = 'CHAM_CONG' | 'AN_TOAN' | 'HO_SO' | 'KHAC';

const TABS: { id: MobileTab; label: string; icon: typeof CalendarCheck }[] = [
  { id: 'CHAM_CONG', label: 'Chấm Công', icon: CalendarCheck },
  { id: 'AN_TOAN', label: 'Hồ sơ an toàn', icon: ShieldCheck },
  { id: 'HO_SO', label: 'Hồ sơ', icon: UserRound },
  { id: 'KHAC', label: 'Khác', icon: LayoutGrid },
];

/** Thanh nút dưới đáy trang chấm công, giống nhau cho nhân viên chính thức và thợ thời vụ. */
export const MobileTabBar: React.FC<{
  activeTab: MobileTab;
  onChange: (tab: MobileTab) => void;
}> = ({ activeTab, onChange }) => (
  <nav
    aria-label="Menu chính"
    className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.06)]"
  >
    <div className="max-w-xl mx-auto flex h-16">
      {TABS.map(({ id, label, icon: Icon }) => {
        const isActive = id === activeTab;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-current={isActive ? 'page' : undefined}
            className={`flex-1 flex flex-col items-center justify-center gap-1 text-[11px] min-[360px]:text-xs whitespace-nowrap font-bold cursor-pointer transition-colors ${
              isActive ? 'text-orange-600' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <Icon className="w-6 h-6" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  </nav>
);

const InfoCard: React.FC<{ title: string; rows: [string, string | undefined][] }> = ({ title, rows }) => (
  <section className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
    <h2 className="text-sm font-extrabold text-slate-900 mb-1">{title}</h2>
    <dl className="divide-y divide-slate-100">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-start justify-between gap-4 py-2.5 text-sm">
          <dt className="text-slate-500 shrink-0">{label}</dt>
          <dd className={`text-right break-words min-w-0 ${value ? 'font-bold text-slate-900' : 'text-slate-500'}`}>
            {value || 'Chưa có'}
          </dd>
        </div>
      ))}
    </dl>
  </section>
);

/** Link chấm công có thể bị chuyển tiếp nên chỉ hiện 4 số cuối của số tài khoản. */
const maskNumber = (value?: string): string => {
  const s = String(value || '').trim();
  return s.length > 4 ? `•••• ${s.slice(-4)}` : s;
};

/** Hồ sơ chỉ xem, không có lương. */
export const MobileProfileTab: React.FC<{
  worker?: SeasonalWorker;
  isPermanent: boolean;
  isLoaded: boolean;
  projectName: string;
}> = ({ worker, isPermanent, isLoaded, projectName }) => (
  <main className="max-w-xl mx-auto w-full px-3 sm:px-6 py-5 space-y-4">
    <h1 className="text-xl font-black text-slate-900">Hồ sơ</h1>
    {!isLoaded || !worker ? (
      <p role="status" className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 text-sm text-amber-900 font-bold">
        Chưa tải được hồ sơ. Hãy kiểm tra mạng và đợi một chút.
      </p>
    ) : (
      <>
        <InfoCard
          title="Thông tin cá nhân"
          rows={[
            ['Họ và tên', worker.fullName],
            ['Mã nhân viên', worker.code],
            ['Số điện thoại', worker.phone],
            // Số CCCD dùng để mở hình CCCD ở Hồ sơ an toàn nên không hiện số nào ở đây
            ['Số CCCD', worker.idCard ? 'Đã có' : ''],
          ]}
        />
        <InfoCard
          title="Công việc"
          rows={
            isPermanent
              ? [
                  ['Loại', 'Nhân viên chính thức'],
                  ['Chức danh', worker.trade],
                  ['Bộ phận', worker.teamName],
                  ['Ngày vào làm', worker.joinDate],
                ]
              : [
                  ['Loại', 'Nhân viên thời vụ'],
                  ['Nghề', worker.trade],
                  ['Tổ đội', worker.teamName],
                  ['Dự án', projectName],
                  ['Ngày vào làm', worker.joinDate],
                ]
          }
        />
        <InfoCard
          title="Tài khoản nhận lương"
          rows={[
            ['Ngân hàng', worker.bankName],
            ['Số tài khoản', maskNumber(worker.bankAccount)],
          ]}
        />
        <p className="text-xs text-slate-500 px-1">Nếu có thông tin sai, hãy báo Quản lý để sửa.</p>
      </>
    )}
  </main>
);

const formatDate = (iso?: string) => (iso ? iso.split('-').reverse().join('/') : '');

const daysUntil = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
};

/** Mốc "sắp hết hạn" 30 ngày, giống mục 0.2 Cảnh Báo Hết Hạn */
const expiryStatus = (doc: SafetyDoc): { text: string; style: string } => {
  if (!doc.expiryDate) return { text: 'Chưa ghi ngày hết hạn', style: 'bg-slate-100 text-slate-700' };
  const left = daysUntil(doc.expiryDate);
  if (left < 0) return { text: 'Đã hết hạn', style: 'bg-rose-100 text-rose-800' };
  if (left === 0) return { text: 'Hết hạn hôm nay', style: 'bg-amber-100 text-amber-900' };
  if (left <= 30) return { text: `Còn ${left} ngày`, style: 'bg-amber-100 text-amber-900' };
  return { text: 'Còn hạn', style: 'bg-emerald-100 text-emerald-800' };
};

const CCCD_SIDE_LABEL: Record<CccdSide, string> = { FRONT: 'Mặt trước', BACK: 'Mặt sau' };

const CccdImage: React.FC<{ personType: HrPersonType; workerCode: string; cccd: string; side: CccdSide }> = ({
  personType,
  workerCode,
  cccd,
  side,
}) => {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setSrc('');
    setError('');
    viewCccdImage(personType, workerCode, cccd, side).then((r) => {
      if (cancelled) return;
      if (r.ok === true) setSrc(r.src);
      else setError(r.error);
    });
    return () => {
      cancelled = true;
    };
  }, [personType, workerCode, cccd, side, attempt]);

  if (error) {
    return (
      <div role="status" className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-sm text-amber-900">
        <p>{error}</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="mt-2 font-bold underline cursor-pointer">
          Thử lại
        </button>
      </div>
    );
  }
  if (!src) return <p role="status" className="rounded-xl bg-slate-100 py-10 text-center text-sm text-slate-600">Đang tải hình…</p>;
  return (
    <img
      src={src}
      alt={`CCCD ${CCCD_SIDE_LABEL[side].toLowerCase()}`}
      onError={() => setError('Điện thoại này không mở được định dạng hình. Hãy báo Quản lý tải lại hình JPG.')}
      className="w-full rounded-xl border border-slate-200"
    />
  );
};

/** Thông tin CCCD: ai cũng thấy đã có hình hay chưa, nhập đúng số CCCD mới thấy số và hình. */
const CccdCard: React.FC<{ personType: HrPersonType; workerCode: string; sides: CccdSide[] }> = ({ personType, workerCode, sides }) => {
  const [input, setInput] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<{ number: string; issueDate: string; expiryDate: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const number = input.replace(/\D/g, '');
    if (number.length !== 12 && number.length !== 9) {
      setError('Số CCCD có 12 số (CMND cũ có 9 số).');
      return;
    }
    setChecking(true);
    setError('');
    const r = await viewCccd(personType, workerCode, number);
    setChecking(false);
    if (r.ok === true) setInfo(r);
    else setError(r.error);
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-3">
      <h2 className="text-sm font-extrabold text-slate-900">Thông tin CCCD</h2>
      {info && (
        <div className="text-sm text-slate-600 space-y-1">
          <p>
            Số CCCD: <strong className="text-slate-900">{info.number}</strong>
          </p>
          {info.issueDate && <p>Ngày cấp: {formatDate(info.issueDate.slice(0, 10))}</p>}
          {info.expiryDate && <p>Hết hạn: {formatDate(info.expiryDate.slice(0, 10))}</p>}
        </div>
      )}
      {(['FRONT', 'BACK'] as CccdSide[]).map((side) => {
        const hasImage = sides.includes(side);
        return (
          <div key={side} className="space-y-1.5">
            <div className="flex items-center justify-between text-sm">
              <span className="text-slate-600">{CCCD_SIDE_LABEL[side]}</span>
              {!(info && hasImage) && (
                <span className={hasImage ? 'font-bold text-emerald-800' : 'text-slate-500'}>{hasImage ? 'Đã có hình' : 'Chưa có hình'}</span>
              )}
            </div>
            {info && hasImage && <CccdImage personType={personType} workerCode={workerCode} cccd={info.number} side={side} />}
          </div>
        );
      })}
      {!info && sides.length > 0 && (
        <form onSubmit={handleSubmit} className="border-t border-slate-100 pt-3 space-y-2">
          <label htmlFor="cccd-check" className="block text-sm font-bold text-slate-900">
            Nhập số CCCD của bạn để xem hình
          </label>
          <div className="flex gap-2">
            <input
              id="cccd-check"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              maxLength={16}
              className="min-w-0 flex-1 px-3 py-2.5 text-base border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
            <button
              type="submit"
              disabled={checking}
              className="px-4 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold shrink-0 cursor-pointer disabled:opacity-60"
            >
              {checking ? 'Đang kiểm tra' : 'Xem hình'}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
};

/** Hồ sơ an toàn chỉ xem: CCCD, rồi tên và hạn dùng của các giấy tờ an toàn. */
export const MobileSafetyTab: React.FC<{ workerCode: string; isPermanent: boolean }> = ({ workerCode, isPermanent }) => {
  const [result, setResult] = useState<SafetyDocsResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const personType: HrPersonType = isPermanent ? 'PERMANENT' : 'SEASONAL';

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    loadSafetyDocs(personType, workerCode).then((res) => {
      if (!cancelled) setResult(res);
    });
    return () => {
      cancelled = true;
    };
  }, [workerCode, personType, attempt]);

  return (
    <main className="max-w-xl mx-auto w-full px-3 sm:px-6 py-5 space-y-4">
      <h1 className="text-xl font-black text-slate-900">Hồ sơ an toàn</h1>
      {!result ? (
        <p role="status" className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3 text-sm text-slate-600">
          Đang tải hồ sơ an toàn…
        </p>
      ) : result.ok === false ? (
        <div role="status" className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 text-sm text-amber-900 font-bold flex items-center justify-between gap-3">
          <span>Chưa tải được hồ sơ an toàn. Hãy kiểm tra mạng rồi thử lại.</span>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="px-3 py-2 rounded-xl bg-amber-400 text-slate-950 text-xs font-black shrink-0 cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      ) : (
        <>
          <CccdCard key={`${personType}:${workerCode}`} personType={personType} workerCode={workerCode} sides={result.cccdSides} />
          {result.docs.length === 0 && (
            <p className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3 text-sm font-bold text-slate-900">
              Bạn chưa có thẻ an toàn, chứng chỉ hay giấy khám sức khỏe trong hệ thống.
            </p>
          )}
          {result.docs.map((doc) => {
            const status = expiryStatus(doc);
            return (
              <section key={doc.id} className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-sm font-extrabold text-slate-900 min-w-0 break-words">{doc.name}</h2>
                  <span className={`px-2.5 py-1 rounded-full text-xs font-bold shrink-0 ${status.style}`}>{status.text}</span>
                </div>
                {doc.issueDate && <p className="text-sm text-slate-600 mt-2">Ngày cấp: {formatDate(doc.issueDate)}</p>}
                {doc.expiryDate && <p className="text-sm text-slate-600 mt-1">Hết hạn: {formatDate(doc.expiryDate)}</p>}
              </section>
            );
          })}
          {result.missing.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs">
              <h2 className="text-sm font-extrabold text-slate-900">Chưa có trong hệ thống</h2>
              <ul className="mt-2 space-y-1.5 text-sm text-slate-600 list-disc pl-5">
                {result.missing.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
              <p className="text-xs text-slate-500 mt-3">Tùy công việc, bạn có thể không cần đủ các loại này.</p>
            </section>
          )}
          <p className="text-xs text-slate-500 px-1">Nếu thiếu hoặc sai giấy tờ, hãy báo Quản lý để bổ sung.</p>
        </>
      )}
    </main>
  );
};

export const MobileOtherTab: React.FC<{
  company: { name: string; address: string; taxCode: string; phone: string };
}> = ({ company }) => (
  <main className="max-w-xl mx-auto w-full px-3 sm:px-6 py-5 space-y-4">
    <h1 className="text-xl font-black text-slate-900">Khác</h1>
    <section className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-2xs space-y-3 text-sm">
      <h2 className="font-extrabold text-slate-900 flex items-center gap-2">
        <Building2 className="w-5 h-5 text-orange-500 shrink-0" />
        Liên hệ công ty
      </h2>
      <p className="font-bold text-slate-900">{company.name}</p>
      <p className="text-slate-600">{company.address}</p>
      <p className="text-slate-600">Mã số thuế: {company.taxCode}</p>
      <a
        href={`tel:${company.phone.replace(/[^\d+]/g, '')}`}
        className="flex items-center justify-center gap-2 py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold"
      >
        <Phone className="w-4 h-4" />
        Gọi {company.phone}
      </a>
    </section>
  </main>
);
