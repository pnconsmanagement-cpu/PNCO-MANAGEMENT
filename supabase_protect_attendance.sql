-- =====================================================================
-- BẢO VỆ NGÀY CÔNG TRÊN SUPABASE (bảng attendance_records)
-- Chặn ngay tại Cloud mọi lần lưu làm MẤT hoặc LÙI ngày công, dù lỗi đến từ máy nào:
--   1. Một ngày đang có công / tăng ca chỉ bị xóa khi lần lưu đó MỚI HƠN lần sửa
--      ngày đó (tức là người dùng vừa bấm xóa thật). Máy giữ bản cũ lưu đè -> ngày
--      đó được giữ lại.
--   2. Cùng một ngày, bản trên Cloud được sửa SAU bản đang gửi lên -> giữ bản Cloud
--      (không cho bản cũ đè bản mới, vd: mất 3h tăng ca vừa nhập).
--   3. Tự tính lại Tổng công / Tổng giờ tăng ca theo các ngày còn lại.
-- An toàn: không xóa / sửa dữ liệu đang có, chỉ kiểm tra các lần lưu MỚI.
-- Chạy lại nhiều lần không sao. Gỡ: xem đoạn "GỠ BẢO VỆ" ở cuối file.
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán toàn bộ file -> Run.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.pncons_try_ts(v text) RETURNS timestamptz
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF v IS NULL OR v = '' THEN RETURN NULL; END IF;
  RETURN v::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.pncons_day_has_value(d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT d IS NOT NULL AND jsonb_typeof(d) = 'object' AND (
    COALESCE(NULLIF(d->>'workUnits', '')::numeric, 0) > 0
    OR COALESCE(NULLIF(d->>'otHours', '')::numeric, 0) > 0
    OR COALESCE(d->>'statusType', '') <> ''
  );
$$;

CREATE OR REPLACE FUNCTION public.pncons_protect_attendance_days() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_days jsonb;
  new_days jsonb;
  k text;
  od jsonb;
  nd jsonb;
  od_ts timestamptz;
  nd_ts timestamptz;
  old_row_ts timestamptz;
  new_row_ts timestamptz;
  st text;
  u numeric;
  ot numeric;
  sum_w numeric := 0;
  sum_ot numeric := 0;
  changed boolean := false;
BEGIN
  old_days := CASE WHEN jsonb_typeof(OLD.attendance_data) = 'object' THEN OLD.attendance_data ELSE '{}'::jsonb END;
  new_days := CASE WHEN jsonb_typeof(NEW.attendance_data) = 'object' THEN NEW.attendance_data ELSE '{}'::jsonb END;
  old_row_ts := OLD.updated_at;
  new_row_ts := NEW.updated_at;

  FOR k, od IN SELECT * FROM jsonb_each(old_days) LOOP
    IF k !~ '^[0-9]{1,2}$' OR NOT public.pncons_day_has_value(od) THEN
      CONTINUE;
    END IF;
    od_ts := COALESCE(public.pncons_try_ts(od->>'updatedAt'), old_row_ts);
    nd := new_days->k;

    IF NOT public.pncons_day_has_value(nd) THEN
      -- Ngày bị bỏ: chỉ cho xóa khi lần lưu này mới hơn lần sửa ngày đó
      IF new_row_ts IS NULL OR od_ts IS NULL OR new_row_ts <= od_ts THEN
        new_days := jsonb_set(new_days, ARRAY[k], od, true);
        changed := true;
      END IF;
    ELSE
      -- Cùng ngày có ở 2 phía: bản Cloud sửa sau -> giữ bản Cloud
      nd_ts := public.pncons_try_ts(nd->>'updatedAt');
      IF nd_ts IS NOT NULL AND public.pncons_try_ts(od->>'updatedAt') IS NOT NULL
         AND public.pncons_try_ts(od->>'updatedAt') > nd_ts THEN
        new_days := jsonb_set(new_days, ARRAY[k], od, true);
        changed := true;
      END IF;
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

DROP TRIGGER IF EXISTS trg_pncons_protect_attendance_days ON public.attendance_records;
CREATE TRIGGER trg_pncons_protect_attendance_days
  BEFORE UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.pncons_protect_attendance_days();

-- =====================================================================
-- GỠ BẢO VỆ (chỉ chạy khi cần tắt):
-- DROP TRIGGER IF EXISTS trg_pncons_protect_attendance_days ON public.attendance_records;
-- =====================================================================
