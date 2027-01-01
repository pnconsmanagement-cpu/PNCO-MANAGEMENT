import React from 'react';
import { Building2, Cloud, RefreshCw, Settings, ShieldCheck, Smartphone, Zap } from 'lucide-react';
import { CompanyConfig } from '../types';
import { AppUser } from '../services/authService';
import { PhanQuyenTab } from './PhanQuyenTab';

/**
 * TRANG CÀI ĐẶT DUY NHẤT CỦA APP
 * Gom các nút trước đây nằm rải rác ở cuối menu trái và trên thanh tiêu đề
 * (Zalo OA, Chấm công di động, Lưu Data & Supabase Cloud, thông tin công ty)
 * cùng phần Tài khoản & phân quyền (chỉ Quản trị).
 * Chỉ tài khoản có quyền "Cài đặt" mới mở được trang này.
 */
interface SettingsTabProps {
  config: CompanyConfig;
  currentUser: AppUser;
  isAdmin: boolean;
  users: AppUser[];
  onSaveUsers: (users: AppUser[]) => Promise<{ success: boolean; message: string }>;

  supabaseConfigured: boolean;
  cloudSyncStatus: 'synced' | 'syncing' | 'error' | 'idle';
  lastSyncedText?: string | null;
  onOpenSupabase: () => void;
  onReloadCloud?: () => void;

  onEditCompany: () => void;
  onOpenZaloSettings: () => void;
  /** Có khi tài khoản được xem bản lương */
  onOpenBatchZalo?: () => void;
  /** Có khi tài khoản được xem chấm công */
  onOpenMobileAttendance?: () => void;

  /** Mục cài đặt khác (vd. thư mục Google Drive lưu hồ sơ nhân sự) */
  extraSections?: React.ReactNode;
}

const Card: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  iconCls: string;
  title: string;
  desc: React.ReactNode;
  children?: React.ReactNode;
}> = ({ icon: Icon, iconCls, title, desc, children }) => (
  <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col gap-3">
    <div className="flex items-start gap-3">
      <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${iconCls}`}>
        <Icon className="w-4.5 h-4.5" />
      </div>
      <div className="min-w-0">
        <h3 className="text-sm font-black text-slate-900">{title}</h3>
        <div className="text-xs text-slate-600 mt-0.5 leading-relaxed">{desc}</div>
      </div>
    </div>
    {children && <div className="flex flex-wrap gap-2 mt-auto">{children}</div>}
  </div>
);

const btn = 'px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-xs';

export const SettingsTab: React.FC<SettingsTabProps> = ({
  config,
  currentUser,
  isAdmin,
  users,
  onSaveUsers,
  supabaseConfigured,
  cloudSyncStatus,
  lastSyncedText,
  onOpenSupabase,
  onReloadCloud,
  onEditCompany,
  onOpenZaloSettings,
  onOpenBatchZalo,
  onOpenMobileAttendance,
  extraSections,
}) => {
  const isZaloReady = Boolean(config.zaloOA?.oaId && config.zaloOA?.accessToken);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <h2 className="text-base font-black text-[#0f3d64] flex items-center gap-2">
          <Settings className="w-5 h-5" />
          CÀI ĐẶT
        </h2>
        <p className="text-xs text-slate-600 mt-1">
          Kết nối Cloud, Zalo OA, thông tin công ty, chấm công di động
          {isAdmin ? ' và tài khoản & phân quyền nhân viên' : ''}. Chỉ tài khoản được cấp quyền <strong>Cài đặt</strong> mới thấy trang này.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <Card
          icon={Cloud}
          iconCls={cloudSyncStatus === 'error' ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}
          title="Lưu Data & Supabase Cloud"
          desc={
            <>
              {!supabaseConfigured ? (
                <span className="text-amber-700 font-semibold">Máy này chưa kết nối Supabase Cloud.</span>
              ) : cloudSyncStatus === 'error' ? (
                <span className="text-rose-700 font-semibold">Có lỗi lưu Cloud, bấm Quản lý để kiểm tra.</span>
              ) : (
                <span className="text-emerald-700 font-semibold">Đã kết nối • Tự động lưu khi nhập.</span>
              )}
              {lastSyncedText ? <> Lần lưu cuối: {lastSyncedText}.</> : null} Link Máy 2, sao lưu và khôi phục nằm trong mục Quản lý.
            </>
          }
        >
          <button type="button" onClick={onOpenSupabase} className={`${btn} bg-[#0f3d64] hover:bg-[#174877] text-white`}>
            <Cloud className="w-3.5 h-3.5" />
            {supabaseConfigured ? 'Quản lý Supabase Cloud' : 'Kết nối Cloud'}
          </button>
          {supabaseConfigured && onReloadCloud && (
            <button
              type="button"
              onClick={onReloadCloud}
              disabled={cloudSyncStatus === 'syncing'}
              className={`${btn} bg-slate-100 hover:bg-slate-200 text-slate-800 disabled:opacity-50`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncStatus === 'syncing' ? 'animate-spin' : ''}`} />
              Tải lại từ Cloud
            </button>
          )}
        </Card>

        <Card
          icon={Zap}
          iconCls="bg-blue-100 text-blue-700"
          title="Zalo OA"
          desc={isZaloReady ? 'Đã có cấu hình Zalo OA. Gửi phiếu lương tự động cho nhân viên.' : 'Chưa cấu hình Zalo OA (Access Token, OA ID, Template ZNS).'}
        >
          <button type="button" onClick={onOpenZaloSettings} className={`${btn} bg-slate-100 hover:bg-slate-200 text-slate-800`}>
            <Settings className="w-3.5 h-3.5" />
            Cài đặt OA
          </button>
          {onOpenBatchZalo && (
            <button type="button" onClick={onOpenBatchZalo} className={`${btn} bg-[#0068FF] hover:bg-[#0052cc] text-white`}>
              <Zap className="w-3.5 h-3.5 text-amber-300 fill-amber-300" />
              Gửi phiếu lương
            </button>
          )}
        </Card>

        {onOpenMobileAttendance && (
          <Card
            icon={Smartphone}
            iconCls="bg-teal-100 text-teal-700"
            title="Chấm công di động"
            desc="Mở giao diện chấm công trên điện thoại của thợ và tổ đội để xem thử hoặc chấm hộ. Link của thợ vẫn mở thẳng, không cần đăng nhập."
          >
            <button type="button" onClick={onOpenMobileAttendance} className={`${btn} bg-emerald-600 hover:bg-emerald-700 text-white`}>
              <Smartphone className="w-3.5 h-3.5" />
              Mở app chấm công
            </button>
          </Card>
        )}

        <Card
          icon={Building2}
          iconCls="bg-sky-100 text-sky-700"
          title="Thông tin công ty"
          desc={
            <>
              <strong>{config.name}</strong>
              <br />
              Kỳ lương, ngày chi trả, ngày công chuẩn ({config.standardWorkDays || 26} ngày).
            </>
          }
        >
          <button type="button" onClick={onEditCompany} className={`${btn} bg-slate-100 hover:bg-slate-200 text-slate-800`}>
            <Building2 className="w-3.5 h-3.5" />
            Sửa thông tin công ty
          </button>
        </Card>
      </div>

      {extraSections}

      {isAdmin ? (
        <PhanQuyenTab users={users} currentUser={currentUser} onSaveUsers={onSaveUsers} />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs text-xs text-slate-600 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-slate-400" />
          Phần tài khoản & phân quyền chỉ tài khoản Quản trị mới xem được.
        </div>
      )}
    </div>
  );
};
