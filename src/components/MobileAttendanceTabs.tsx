import React from 'react';
import { Building2, CalendarCheck, LayoutGrid, Phone, UserRound } from 'lucide-react';
import { SeasonalWorker } from '../types';

export type MobileTab = 'CHAM_CONG' | 'HO_SO' | 'KHAC';

const TABS: { id: MobileTab; label: string; icon: typeof CalendarCheck; permanentOnly?: boolean }[] = [
  { id: 'CHAM_CONG', label: 'Chấm Công', icon: CalendarCheck },
  { id: 'HO_SO', label: 'Hồ sơ', icon: UserRound },
  { id: 'KHAC', label: 'Khác', icon: LayoutGrid, permanentOnly: true },
];

/** Thanh nút dưới đáy trang chấm công. Mục "Khác" chỉ dành cho nhân viên chính thức. */
export const MobileTabBar: React.FC<{
  activeTab: MobileTab;
  isPermanent: boolean;
  onChange: (tab: MobileTab) => void;
}> = ({ activeTab, isPermanent, onChange }) => (
  <nav
    aria-label="Menu chính"
    className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.06)]"
  >
    <div className="max-w-xl mx-auto flex h-16">
      {TABS.filter((t) => isPermanent || !t.permanentOnly).map(({ id, label, icon: Icon }) => {
        const isActive = id === activeTab;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-current={isActive ? 'page' : undefined}
            className={`flex-1 flex flex-col items-center justify-center gap-1 text-xs font-bold cursor-pointer transition-colors ${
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
