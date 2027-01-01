import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {installSafeLocalStorage} from './utils/safeLocalStorage';
import {startVersionWatch} from './utils/versionWatch';
import App, {checkShouldShowAttendanceView} from './App.tsx';
import {WorkerDeviceGate} from './components/WorkerDeviceGate';
import {isWorkerDevice} from './utils/workerDevice';
import './index.css';

// Phải chạy TRƯỚC khi App khởi động để mọi lệnh lưu localStorage đều được bảo vệ khi bộ nhớ đầy
installSafeLocalStorage();

// Nhắc tải lại khi có bản app mới (máy chạy bản cũ có thể ghi đè dữ liệu theo cách cũ)
startVersionWatch();

// Máy đã mở link chấm công thì không vào được trang quản lý lương
const isAdminBlocked = isWorkerDevice() && !checkShouldShowAttendanceView().shouldShow;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isAdminBlocked ? <WorkerDeviceGate /> : <App />}
  </StrictMode>,
);
