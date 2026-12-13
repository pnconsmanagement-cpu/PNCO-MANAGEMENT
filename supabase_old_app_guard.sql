-- =====================================================================
-- KHÓA GHI TỪ APP BẢN CŨ (vd: bản AI Studio *.run.app, tab trình duyệt chưa tải lại)
-- App bản mới gửi kèm mã phiên bản (header x-pncons-client) mỗi lần lưu.
-- Lần lưu nào KHÔNG có mã này, hoặc mã cũ hơn mức tối thiểu, sẽ bị từ chối
-- -> bản app cũ không thể ghi đè / xóa dữ liệu nữa. Bản cũ vẫn XEM được.
--
-- An toàn:
--   * Không xóa, không sửa bất kỳ dòng dữ liệu nào. Chỉ thêm 1 hàm kiểm tra + trigger.
--   * Sửa trực tiếp trong Supabase (SQL Editor, Table Editor) vẫn ghi bình thường.
--   * Chạy lại nhiều lần không sao.
--   * Muốn gỡ khóa: chạy đoạn "GỠ KHÓA" ở cuối file.
--
-- QUAN TRỌNG: chỉ chạy SAU KHI app trên Vercel đã lên bản mới (có nhãn "Đã tự lưu"),
-- nếu không app đang dùng cũng bị chặn lưu.
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán toàn bộ file này -> Run.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.pncons_block_old_app() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  min_version CONSTANT bigint := 20261213;  -- phải khớp PNCONS_CLIENT_VERSION trong app
  hdrs text;
  ver text;
BEGIN
  hdrs := current_setting('request.headers', true);
  -- Không đi qua API (SQL Editor, Table Editor, trigger nội bộ) -> cho phép
  IF hdrs IS NULL OR hdrs = '' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  BEGIN
    ver := hdrs::json->>'x-pncons-client';
  EXCEPTION WHEN others THEN
    ver := NULL;
  END;

  IF ver ~ '^[0-9]{1,12}$' AND ver::bigint >= min_version THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'PNCONS: App bản cũ không được lưu nữa. Hãy mở app bản mới (pnco-management-ncep.vercel.app) và bấm Ctrl+F5, hoặc xin link chấm công mới.'
    USING ERRCODE = 'P0001';
END
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['company_config', 'employees', 'seasonal_workers', 'team_workers', 'projects', 'payroll_records', 'salary_advances', 'attendance_records'])
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_block_old_app ON public.%I;', tbl);
      EXECUTE format('CREATE TRIGGER trg_pncons_block_old_app BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pncons_block_old_app();', tbl);
    END IF;
  END LOOP;
END
$$;

-- =====================================================================
-- GỠ KHÓA (chỉ chạy khi cần tắt khóa):
-- DO $$ DECLARE tbl text; BEGIN
--   FOR tbl IN SELECT unnest(ARRAY['company_config','employees','seasonal_workers','team_workers','projects','payroll_records','salary_advances','attendance_records'])
--   LOOP EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_block_old_app ON public.%I;', tbl); END LOOP;
-- END $$;
-- =====================================================================
