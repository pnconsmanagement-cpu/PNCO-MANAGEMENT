-- =====================================================================
-- KHÓA CHU KỲ LƯƠNG THỢ THỜI VỤ (Lương 1 Tuần / 2 Tuần / Tháng / Tổ Đội)
-- Chu kỳ lương chỉ được đổi khi người dùng THỰC SỰ chọn chu kỳ mới trên app
-- (app gửi kèm dấu thời gian worker_data.cycleUpdatedAt mới hơn).
-- Máy nào chưa tải lại bản app mới / đang giữ dữ liệu cũ mà lưu chấm công, đơn giá,
-- tạm ứng... thì chu kỳ lương trên Cloud được GIỮ NGUYÊN, phần còn lại vẫn lưu bình thường.
-- Không xóa dòng nào, không sửa dữ liệu đang có. Chạy lại nhiều lần không sao.
-- Cách chạy: Supabase -> SQL Editor -> dán toàn bộ file này -> Run.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.pncons_guard_seasonal_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_cycle text;
  new_cycle text;
  old_ts numeric := 0;
  new_ts numeric := 0;
BEGIN
  old_cycle := COALESCE(NULLIF(OLD.worker_data->>'payrollCycleType', ''), OLD.payroll_cycle_type);
  new_cycle := COALESCE(NULLIF(NEW.worker_data->>'payrollCycleType', ''), NEW.payroll_cycle_type);
  IF old_cycle IS NULL OR new_cycle IS NULL OR new_cycle = old_cycle THEN
    RETURN NEW;
  END IF;

  IF (OLD.worker_data->>'cycleUpdatedAt') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    old_ts := (OLD.worker_data->>'cycleUpdatedAt')::numeric;
  END IF;
  IF (NEW.worker_data->>'cycleUpdatedAt') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    new_ts := (NEW.worker_data->>'cycleUpdatedAt')::numeric;
  END IF;

  -- Người dùng vừa chủ động đổi chu kỳ (dấu thời gian mới hơn) -> cho phép
  IF new_ts > old_ts THEN
    RETURN NEW;
  END IF;

  -- Không có lần đổi chu kỳ mới hơn -> giữ nguyên chu kỳ đang có trên Cloud
  NEW.payroll_cycle_type := old_cycle;
  NEW.worker_data := jsonb_set(COALESCE(NEW.worker_data, '{}'::jsonb), '{payrollCycleType}', to_jsonb(old_cycle));
  IF old_ts > 0 THEN
    NEW.worker_data := jsonb_set(NEW.worker_data, '{cycleUpdatedAt}', to_jsonb(old_ts));
  END IF;
  -- Nếu máy cũ định chuyển sang Tổ Đội (đơn giá ngày = 0) mà bị chặn: giữ lại đơn giá ngày cũ
  IF new_cycle = 'TEAM' AND old_cycle <> 'TEAM' THEN
    NEW.daily_rate := OLD.daily_rate;
    IF OLD.worker_data ? 'dailyRate' THEN
      NEW.worker_data := jsonb_set(NEW.worker_data, '{dailyRate}', OLD.worker_data->'dailyRate');
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_pncons_cycle_guard ON public.seasonal_workers;
CREATE TRIGGER trg_pncons_cycle_guard
  BEFORE UPDATE ON public.seasonal_workers
  FOR EACH ROW EXECUTE FUNCTION public.pncons_guard_seasonal_cycle();
