import React, { useEffect, useState } from 'react';
import { Building2, CalendarCheck, LayoutGrid, Phone, ShieldCheck, UserRound } from 'lucide-react';
import { SeasonalWorker } from '../types';
import { loadSafetyDocs, SafetyDoc, SafetyDocsResult } from '../services/hrRecordsService';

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

/** Link chấm công có thể bị chuyển tiếp nên chỉ hiện 4 số cuối của CCCD và số tài khoản. */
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
            ['Số CCCD', maskNumber(worker.idCard)],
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

/** Hồ sơ an toàn chỉ xem: tên giấy tờ và hạn dùng, không có số giấy tờ và file gốc. */
export const MobileSafetyTab: React.FC<{
  workerCode: string;
  isPermanent: boolean;
  /** Cách tải khi trang mở bằng link riêng (qua máy chủ) */
  load?: () => Promise<SafetyDocsResult>;
}> = ({ workerCode, isPermanent, load }) => {
  const [result, setResult] = useState<SafetyDocsResult | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    (load ? load() : loadSafetyDocs(isPermanent ? 'PERMANENT' : 'SEASONAL', workerCode)).then((res) => {
      if (!cancelled) setResult(res);
    });
    return () => {
      cancelled = true;
    };
  }, [workerCode, isPermanent, load, attempt]);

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
          {result.docs.length === 0 && (
            <p className="bg-white border border-slate-200/80 rounded-2xl px-4 py-3 text-sm font-bold text-slate-900">
              Bạn chưa có giấy tờ an toàn nào trong hệ thống.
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
