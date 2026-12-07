-- =====================================================================
-- SAO LƯU TỰ ĐỘNG: LỊCH SỬ THAY ĐỔI DỮ LIỆU (data_history)
-- Mỗi khi 1 dòng bị SỬA hoặc XÓA ở 8 bảng chính, bản CŨ của dòng đó được
-- tự động lưu vào bảng data_history (giữ 90 ngày) để có thể khôi phục.
-- Chạy được nhiều lần, không ảnh hưởng dữ liệu đang có.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.data_history (
  id BIGSERIAL PRIMARY KEY,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  old_data JSONB NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_data_history_time ON public.data_history(changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_data_history_row ON public.data_history(table_name, row_id, changed_at DESC);

CREATE OR REPLACE FUNCTION public.pncons_log_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Bỏ qua lần lưu không đổi gì (chỉ khác updated_at) để bảng lịch sử không phình to
  IF TG_OP = 'UPDATE' AND (to_jsonb(OLD) - 'updated_at' - 'pncons_touched_at') = (to_jsonb(NEW) - 'updated_at' - 'pncons_touched_at') THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.data_history(table_name, row_id, operation, old_data)
  VALUES (TG_TABLE_NAME, COALESCE(to_jsonb(OLD)->>'id', ''), TG_OP, to_jsonb(OLD));
  -- Thỉnh thoảng dọn bản ghi cũ hơn 90 ngày
  IF random() < 0.01 THEN
    DELETE FROM public.data_history WHERE changed_at < now() - interval '90 days';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['company_config', 'employees', 'seasonal_workers', 'team_workers', 'projects', 'payroll_records', 'salary_advances', 'attendance_records'])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_history ON public.%I;', tbl);
    EXECUTE format('CREATE TRIGGER trg_pncons_history AFTER UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pncons_log_history();', tbl);
  END LOOP;
END
$$;

-- Ứng dụng chỉ được ĐỌC lịch sử, không được sửa / xóa lịch sử
ALTER TABLE public.data_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read data history" ON public.data_history;
CREATE POLICY "Read data history" ON public.data_history FOR SELECT TO anon USING (true);
REVOKE INSERT, UPDATE, DELETE ON public.data_history FROM anon;
