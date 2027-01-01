-- =====================================================================
-- 0.4 CÀI ĐẶT LƯU HỒ SƠ NHÂN SỰ (link thư mục Google Drive...)
--
-- Hướng dẫn: Supabase Dashboard -> SQL Editor -> dán toàn bộ file này -> RUN.
-- Chạy lại nhiều lần cũng không sao, không xóa dữ liệu đang có.
-- (File supabase_hr_records.sql cũng đã có sẵn phần này.)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.hr_settings (
  key TEXT PRIMARY KEY,                 -- vd 'drive_folder'
  value TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.hr_settings_touch()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_hr_settings_touch ON public.hr_settings;
CREATE TRIGGER trg_hr_settings_touch BEFORE UPDATE ON public.hr_settings
  FOR EACH ROW EXECUTE FUNCTION public.hr_settings_touch();

ALTER TABLE public.hr_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public access to hr_settings" ON public.hr_settings;
CREATE POLICY "Public access to hr_settings" ON public.hr_settings FOR ALL TO anon USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hr_settings TO anon;

NOTIFY pgrst, 'reload schema';
