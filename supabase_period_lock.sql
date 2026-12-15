-- =====================================================================
-- CHỐT KỲ LƯƠNG (pncons_period_locks)
-- Khi bấm "Chốt kỳ" trên Bản Lương, app lưu 1 dòng vào bảng này: các ngày của kỳ,
-- danh sách thợ của kỳ và số liệu lương lúc chốt.
-- Trigger trên attendance_records: ngày nằm trong kỳ đã chốt của đúng thợ đó
-- KHÔNG THỂ bị thêm / sửa / xóa nữa (từ bất kỳ máy, link, bản app nào).
-- Muốn sửa: bấm "Mở chốt" trên app (xóa dòng chốt), sửa, rồi chốt lại.
-- An toàn: không đổi / xóa dữ liệu đang có. Chạy lại nhiều lần không sao.
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán toàn bộ file -> Run.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.pncons_period_locks (
  id TEXT PRIMARY KEY,               -- vd: 2026-12_W1
  label TEXT,
  cycle_type TEXT,
  dates DATE[] NOT NULL,             -- các ngày của kỳ
  worker_codes TEXT[] NOT NULL,      -- thợ thuộc kỳ
  snapshot JSONB,                    -- số liệu lương lúc chốt
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.pncons_period_locks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public access to pncons_period_locks" ON public.pncons_period_locks;
CREATE POLICY "Public access to pncons_period_locks" ON public.pncons_period_locks
  FOR ALL TO anon USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.pncons_enforce_period_lock() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  locked_days int[];
  r record;
  old_days jsonb;
  new_days jsonb;
  d int;
  k text;
  nd jsonb;
  st text;
  u numeric;
  ot numeric;
  sum_w numeric := 0;
  sum_ot numeric := 0;
  changed boolean := false;
  code text;
  y int;
  m int;
BEGIN
  IF TG_OP = 'DELETE' THEN
    code := OLD.worker_code; y := OLD.year; m := OLD.month;
  ELSE
    code := NEW.worker_code; y := NEW.year; m := NEW.month;
  END IF;

  SELECT array_agg(DISTINCT EXTRACT(DAY FROM dd)::int) INTO locked_days
  FROM public.pncons_period_locks l, unnest(l.dates) dd
  WHERE code = ANY(l.worker_codes)
    AND EXTRACT(YEAR FROM dd)::int = y
    AND EXTRACT(MONTH FROM dd)::int = m;

  IF locked_days IS NULL OR array_length(locked_days, 1) IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  -- Xóa cả dòng chấm công có ngày đã chốt -> không cho xóa
  IF TG_OP = 'DELETE' THEN
    RETURN NULL;
  END IF;

  old_days := CASE WHEN TG_OP = 'UPDATE' AND jsonb_typeof(OLD.attendance_data) = 'object' THEN OLD.attendance_data ELSE '{}'::jsonb END;
  new_days := CASE WHEN jsonb_typeof(NEW.attendance_data) = 'object' THEN NEW.attendance_data ELSE '{}'::jsonb END;

  FOREACH d IN ARRAY locked_days LOOP
    k := d::text;
    IF (old_days ? k) THEN
      IF NOT (new_days ? k) OR new_days->k IS DISTINCT FROM old_days->k THEN
        new_days := jsonb_set(new_days, ARRAY[k], old_days->k, true);
        changed := true;
      END IF;
    ELSIF (new_days ? k) THEN
      new_days := new_days - k;
      changed := true;
    END IF;
    -- khóa kiểu "05" (nếu có)
    k := lpad(d::text, 2, '0');
    IF k <> d::text AND (new_days ? k) AND NOT (old_days ? k) THEN
      new_days := new_days - k;
      changed := true;
    END IF;
  END LOOP;

  IF changed THEN
    NEW.attendance_data := new_days;
    FOR k, nd IN SELECT * FROM jsonb_each(new_days) LOOP
      IF k !~ '^[0-9]{1,2}$' OR jsonb_typeof(nd) <> 'object' THEN CONTINUE; END IF;
      st := COALESCE(nd->>'statusType', '');
      u := COALESCE(NULLIF(nd->>'workUnits', '')::numeric, 0);
      ot := COALESCE(NULLIF(nd->>'otHours', '')::numeric, 0);
      IF st = 'ABSENT' AND ot > 0 THEN st := 'OT_ONLY'; END IF;
      IF st = 'LATE' THEN
        sum_w := sum_w + CASE WHEN u > 0 THEN u ELSE 1 END;
        sum_ot := sum_ot + ot;
      ELSIF st = 'OT_ONLY' THEN
        sum_ot := sum_ot + ot;
      ELSIF st NOT IN ('ABSENT', 'LEAVE') THEN
        IF u > 0 THEN sum_w := sum_w + u; END IF;
        sum_ot := sum_ot + ot;
      END IF;
    END LOOP;
    NEW.total_work_days := round(sum_w, 1);
    NEW.total_ot_hours := round(sum_ot, 1);
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_pncons_enforce_period_lock ON public.attendance_records;
-- Tên bắt đầu bằng "trg_pncons_z" để chạy SAU các trigger bảo vệ khác (Postgres chạy theo thứ tự tên)
DROP TRIGGER IF EXISTS trg_pncons_z_period_lock ON public.attendance_records;
CREATE TRIGGER trg_pncons_z_period_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.pncons_enforce_period_lock();

-- Bảng chốt kỳ cũng chỉ cho app bản mới ghi (nếu đã chạy supabase_old_app_guard.sql)
DO $$
BEGIN
  IF to_regprocedure('public.pncons_block_old_app()') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_pncons_block_old_app ON public.pncons_period_locks;
    CREATE TRIGGER trg_pncons_block_old_app BEFORE INSERT OR UPDATE OR DELETE ON public.pncons_period_locks
      FOR EACH ROW EXECUTE FUNCTION public.pncons_block_old_app();
  END IF;
END
$$;

-- =====================================================================
-- GỠ (chỉ khi cần tắt hẳn tính năng chốt kỳ):
-- DROP TRIGGER IF EXISTS trg_pncons_z_period_lock ON public.attendance_records;
-- =====================================================================
