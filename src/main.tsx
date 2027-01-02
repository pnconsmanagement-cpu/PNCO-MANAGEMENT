import {StrictMode, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {installSafeLocalStorage} from './utils/safeLocalStorage';
import {startVersionWatch} from './utils/versionWatch';
import {forgetCompanyData, isWorkerDevice, rememberWorkerDevice} from './utils/workerDevice';
import {isWorkerLinkPage, restoreToken} from './utils/workerLink';
import {getManagerToken, getServerStatus, isSessionRejected, loginOnServer, readSession} from './services/managerSession';
import './index.css';

// Phải chạy TRƯỚC khi App khởi động để mọi lệnh lưu localStorage đều được bảo vệ khi bộ nhớ đầy
installSafeLocalStorage();

// Nhắc tải lại khi có bản app mới (máy chạy bản cũ có thể ghi đè dữ liệu theo cách cũ)
startVersionWatch();

const root = createRoot(document.getElementById('root')!);
const render = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>);

/** Bảng chấm công chỉ của 1 người, đi qua máy chủ */
const openWorkerPage = async (linkCode?: string) => {
  rememberWorkerDevice();
  if (isWorkerDevice()) forgetCompanyData();
  const {WorkerLinkApp} = await import('./worker/WorkerLinkApp');
  render(<WorkerLinkApp linkCode={linkCode} />);
};

// Link cũ cần biết dữ liệu đã khóa chưa; nhớ lại để các lần sau mở thẳng, không phải hỏi máy chủ trước
const LOCKED_KEY = 'pncons_data_locked';

const start = async () => {
  if (isWorkerLinkPage()) return openWorkerPage();

  const serverStatus = getServerStatus();
  const {default: App, checkShouldShowAttendanceView} = await import('./App.tsx');
  const {shouldShow: isAttendanceView, workerCode = ''} = checkShouldShowAttendanceView();
  // Máy đã mở link chấm công thì không vào được trang quản lý lương
  if (isWorkerDevice() && !isAttendanceView) {
    const {WorkerDeviceGate} = await import('./components/WorkerDeviceGate');
    return render(<WorkerDeviceGate />);
  }

  if (isAttendanceView && !readSession()) {
    // Link chấm công đang dùng: chưa khóa thì mở như trước, đã khóa thì đi qua máy chủ
    const openLocked = () => {
      restoreToken(workerCode);
      return openWorkerPage(workerCode);
    };
    if (localStorage.getItem(LOCKED_KEY)) return openLocked();
    render(<App />);
    if (!(await serverStatus)?.locked) return;
    localStorage.setItem(LOCKED_KEY, '1');
    return openLocked();
  }

  // Dữ liệu đã khóa: phải đăng nhập trước khi app tải dữ liệu. Không hỏi được máy chủ thì mở app như lúc mất mạng.
  if ((await serverStatus)?.locked) {
    await getManagerToken();
    if (!readSession() || isSessionRejected()) {
      const {LoginScreen} = await import('./components/LoginScreen');
      return render(
        <LoginScreen
          onServerLogin={async (username, password, remember) => {
            const error = await loginOnServer(username, password, remember);
            if (!error) window.location.reload();
            return error;
          }}
        />,
      );
    }
  }
  render(<App />);
};

start().catch((err) => {
  console.error('Không tải được trang:', err);
  render(
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-5 text-center text-slate-800">
      <p className="font-bold">Chưa tải được trang. Hãy kiểm tra mạng rồi tải lại.</p>
      <button type="button" onClick={() => window.location.reload()} className="px-4 py-2.5 rounded-xl bg-orange-600 text-white font-bold cursor-pointer">
        Tải lại
      </button>
    </main>,
  );
});
