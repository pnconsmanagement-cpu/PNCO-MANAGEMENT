-- =====================================================================
-- MỞ LẠI dữ liệu như trước khi chạy supabase_khoa_du_lieu.sql (chỉ dùng khi có sự cố).
-- Sau khi chạy: ai có link chấm công lại xem / sửa được dữ liệu mọi người như trước.
-- Bảng chấm công và trang quản lý vẫn dùng bình thường. Không đụng tới dòng dữ liệu nào.
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán toàn bộ file này -> Run.
-- =====================================================================
BEGIN;
DO $$
DECLARE
  q record;
BEGIN
  IF to_regclass('pncons_khoa.quyen_cu') IS NULL THEN
    RAISE EXCEPTION 'Dữ liệu chưa từng bị khóa bằng supabase_khoa_du_lieu.sql, không có gì để mở.';
  END IF;
  -- Không tắt lại RLS: bảng đã có quyền riêng cho Quản lý, chỉ cần mở thêm cho khóa công khai
  FOR q IN SELECT lenh FROM pncons_khoa.quyen_cu ORDER BY luc, lenh
  LOOP
    BEGIN
      IF q.lenh LIKE 'ALTER TABLE % DISABLE ROW LEVEL SECURITY' THEN
        EXECUTE format('CREATE POLICY "mo lai" ON %s FOR ALL TO anon USING (true) WITH CHECK (true)', split_part(q.lenh, ' ', 3));
      ELSE
        EXECUTE q.lenh;
      END IF;
    EXCEPTION WHEN duplicate_object OR undefined_table OR undefined_function THEN
      NULL;
    END;
  END LOOP;
END
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT 'ĐÃ MỞ LẠI như trước khi khóa.' AS ket_qua;
