-- =====================================================================
-- TĂNG TỐC TẢI DỮ LIỆU: DẤU THỜI GIAN THAY ĐỔI THẬT (pncons_touched_at)
-- Mỗi khi 1 dòng thật sự thay đổi, cột pncons_touched_at được Supabase tự cập nhật.
-- Ứng dụng dùng cột này để CHỈ tải lại những dòng vừa đổi thay vì tải toàn bộ.
-- Chỉ THÊM cột + trigger, không xóa / sửa dữ liệu nào. Chạy lại nhiều lần không sao.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.pncons_touch_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'pncons_touched_at') = (to_jsonb(OLD) - 'pncons_touched_at') THEN
    NEW.pncons_touched_at := OLD.pncons_touched_at;   -- không đổi gì -> giữ nguyên dấu
  ELSE
    NEW.pncons_touched_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['employees', 'seasonal_workers', 'attendance_records'])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS pncons_touched_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();', tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_touch ON public.%I;', tbl);
    EXECUTE format('CREATE TRIGGER trg_pncons_touch BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pncons_touch_row();', tbl);
  END LOOP;
END
$$;

-- Bảng lịch sử (data_history): bỏ qua cột dấu thời gian khi so sánh để không ghi lịch sử thừa
CREATE OR REPLACE FUNCTION public.pncons_log_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(OLD) - 'updated_at' - 'pncons_touched_at') = (to_jsonb(NEW) - 'updated_at' - 'pncons_touched_at') THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.data_history(table_name, row_id, operation, old_data)
  VALUES (TG_TABLE_NAME, COALESCE(to_jsonb(OLD)->>'id', ''), TG_OP, to_jsonb(OLD));
  IF random() < 0.01 THEN
    DELETE FROM public.data_history WHERE changed_at < now() - interval '90 days';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

-- Để PostgREST nhận cột mới ngay
NOTIFY pgrst, 'reload schema';
