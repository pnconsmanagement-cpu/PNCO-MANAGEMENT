import { useCallback, useMemo, useState } from 'react';
import { MobileAttendanceApp } from '../components/MobileAttendanceApp';
import { workerApi as api, saveOwnAttendance, WorkerApi } from '../services/chamCongApi';
import { CompanyConfig, SeasonalWorker } from '../types';
import { dropSavedToken, getWorkerLinkCode, isWorkerLinkPage, saveToken } from '../utils/workerLink';
import { ConfirmIdentity } from './ConfirmIdentity';
import { WorkerLinkNotice } from './WorkerLinkNotice';

const NO_WORKERS: SeasonalWorker[] = [];
const NO_CONFIG = {} as CompanyConfig;
const ignoreLocalUpdate = () => {};

/**
 * Bảng chấm công của 1 người, không có khóa Supabase. linkCode = mã nhân viên trong link cũ (link riêng thì không có);
 * máy chưa xác nhận thì hỏi 6 số cuối CCCD trước.
 */
export const WorkerLinkApp = ({ linkCode = '' }: { linkCode?: string }) => {
  const [isConfirmed, setIsConfirmed] = useState(isWorkerLinkPage);
  const [code, setCode] = useState(() => getWorkerLinkCode() || linkCode);
  const [blockedMessage, setBlockedMessage] = useState('');

  const pageApi = useMemo<WorkerApi>(
    () => ({
      ...api,
      load: async (year, month) => {
        const res = await api.load(year, month);
        if (res.ok === true) setCode(res.worker.code);
        else if (res.code === 'LINK_SAI' && dropSavedToken(linkCode)) setIsConfirmed(false);
        else if (res.code === 'LINK_SAI' || res.code.endsWith('NOT_ON_CLOUD')) setBlockedMessage(res.loi);
        return res;
      },
    }),
    [linkCode]
  );

  const save = useCallback(async (worker: SeasonalWorker, year: number, month: number) => {
    const rec = worker.monthlyAttendance?.[`${year}-${String(month).padStart(2, '0')}`] as any;
    const res = await saveOwnAttendance(year, month, rec?.days || {}, rec?.__deletedDays || []);
    return {
      cloudSaved: res.ok,
      savedAt: new Date().toLocaleTimeString('vi-VN'),
      error: res.ok === true ? undefined : res.code.endsWith('NOT_ON_CLOUD') ? res.code : res.loi,
    };
  }, []);

  if (blockedMessage) return <WorkerLinkNotice message={blockedMessage} />;

  if (!isConfirmed) {
    return (
      <ConfirmIdentity
        workerCode={linkCode}
        onConfirmed={(token) => {
          saveToken(linkCode, token);
          setCode(getWorkerLinkCode());
          setIsConfirmed(true);
        }}
      />
    );
  }

  return (
    <MobileAttendanceApp
      workers={NO_WORKERS}
      config={NO_CONFIG}
      initialWorkerCode={code}
      workerApi={pageApi}
      onUpdateWorker={ignoreLocalUpdate}
      onSaveWorkerAttendance={save}
    />
  );
};
