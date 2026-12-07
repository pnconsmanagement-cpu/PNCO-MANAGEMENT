import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {installSafeLocalStorage} from './utils/safeLocalStorage';
import App from './App.tsx';
import './index.css';

// Phải chạy TRƯỚC khi App khởi động để mọi lệnh lưu localStorage đều được bảo vệ khi bộ nhớ đầy
installSafeLocalStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
