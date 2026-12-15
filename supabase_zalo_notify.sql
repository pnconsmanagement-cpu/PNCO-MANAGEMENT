-- =====================================================================
-- BÁO ZALO KHI CÔNG NHÂN THỜI VỤ CHẤM CÔNG (Zalo Bot, miễn phí)
-- Mỗi khi một thợ thời vụ chấm công (thêm hoặc sửa ngày công / tăng ca) và
-- dữ liệu lên Supabase, Supabase tự gửi 1 tin Zalo tới Minh hoặc nhóm Zalo
-- quản lý. Máy nào chấm cũng gửi, không cần mở app trên máy tính.
--
-- Chỉ báo các ngày trong 7 ngày gần nhất (giờ Việt Nam), để khi kế toán sửa
-- hoặc đẩy lại dữ liệu tháng cũ thì không bị gửi tin hàng loạt.
-- Lỗi gửi Zalo KHÔNG BAO GIỜ làm hỏng việc lưu chấm công.
--
-- CÁCH CÀI (chạy 1 lần, chạy lại nhiều lần cũng không sao):
--   1. Supabase -> SQL Editor -> New query -> dán toàn bộ file này -> Run.
--   2. Xem hướng dẫn "BẬT BÁO ZALO" trong HUONG_DAN_DEPLOY_VERCEL_SUPABASE.md
--      để điền Bot Token và lấy mã cuộc trò chuyện (chat_id).
-- Tắt tạm:  UPDATE public.pncons_zalo_bot_settings SET enabled = false WHERE id = 1;
-- Gỡ hẳn:   xem đoạn "GỠ BÁO ZALO" ở cuối file.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pg_net;

-- 1. Bảng cấu hình Zalo Bot (1 dòng). Bật RLS và KHÔNG cấp quyền cho anon,
--    nên app / điện thoại không đọc được Bot Token, chỉ database dùng.
CREATE TABLE IF NOT EXISTS public.pncons_zalo_bot_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled BOOLEAN NOT NULL DEFAULT true,
  bot_token TEXT,
  chat_id TEXT,
  lookback_days INTEGER NOT NULL DEFAULT 7,
  updated_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.pncons_zalo_bot_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pncons_zalo_bot_settings FROM anon, authenticated;
INSERT INTO public.pncons_zalo_bot_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
-- Địa chỉ máy chủ Zalo Bot API (Zalo đã chuyển từ bot-api.zapps.me sang bot-api.zaloplatforms.com).
ALTER TABLE public.pncons_zalo_bot_settings
  ADD COLUMN IF NOT EXISTS api_base TEXT NOT NULL DEFAULT 'https://bot-api.zaloplatforms.com';
UPDATE public.pncons_zalo_bot_settings SET api_base = 'https://bot-api.zaloplatforms.com'
  WHERE id = 1 AND api_base = 'https://bot-api.zapps.me';

-- 2. Gửi 1 tin nhắn văn bản qua Zalo Bot API (bất đồng bộ, không chặn việc lưu).
CREATE OR REPLACE FUNCTION public.pncons_zalo_send(p_text text, p_chat_id text DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  s public.pncons_zalo_bot_settings%ROWTYPE;
  v_chat text;
BEGIN
  SELECT * INTO s FROM public.pncons_zalo_bot_settings WHERE id = 1;
  v_chat := COALESCE(p_chat_id, s.chat_id);
  IF s.bot_token IS NULL OR btrim(s.bot_token) = '' OR v_chat IS NULL OR btrim(v_chat) = '' THEN
    RETURN NULL;
  END IF;
  RETURN net.http_post(
    url := rtrim(s.api_base, '/') || '/bot' || btrim(s.bot_token) || '/sendMessage',
    body := jsonb_build_object('chat_id', btrim(v_chat), 'text', left(p_text, 1900)),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pncons_zalo_send(text, text) FROM PUBLIC, anon, authenticated;

-- 2b. Đổi chữ sang số an toàn (dữ liệu lạ thì coi như 0).
CREATE OR REPLACE FUNCTION public.pncons_zalo_num(v text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF v IS NULL OR btrim(v) = '' THEN RETURN 0; END IF;
  RETURN v::numeric;
EXCEPTION WHEN others THEN
  RETURN 0;
END;
$$;

-- 3. Trigger: so ngày công cũ / mới của thợ thời vụ, báo các ngày vừa chấm.
CREATE OR REPLACE FUNCTION public.pncons_notify_seasonal_attendance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  s public.pncons_zalo_bot_settings%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := COALESCE(NEW.attendance_data, '{}'::jsonb);
  k text;
  d jsonb;
  od jsonb;
  v_day int;
  v_date date;
  v_units numeric;
  v_ot numeric;
  v_lines text[] := ARRAY[]::text[];
  v_count int := 0;
  v_name text;
  v_trade text;
  v_project text;
  v_line text;
  v_msg text;
  v_status text;
  v_n int;
BEGIN
  IF COALESCE(NEW.worker_type, '') <> 'SEASONAL' OR jsonb_typeof(v_new) <> 'object' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO s FROM public.pncons_zalo_bot_settings WHERE id = 1;
  IF NOT FOUND OR NOT s.enabled OR s.bot_token IS NULL OR s.chat_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT sw.name, sw.trade, sw.project INTO v_name, v_trade, v_project
  FROM public.seasonal_workers sw WHERE sw.code = NEW.worker_code LIMIT 1;
  v_name := COALESCE(NULLIF(btrim(v_name), ''), NULLIF(btrim(NEW.worker_name), ''), 'Công nhân');
  v_project := COALESCE(NULLIF(btrim(v_project), ''), NULLIF(btrim(NEW.project_code), ''), '');

  IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.attendance_data) = 'object' THEN
    v_old := OLD.attendance_data;
  END IF;

  FOR k, d IN SELECT key, value FROM jsonb_each(v_new) ORDER BY (CASE WHEN key ~ '^\d+$' THEN key::int ELSE 99 END) LOOP
    CONTINUE WHEN k !~ '^\d+$' OR jsonb_typeof(d) <> 'object';
    v_day := k::int;
    CONTINUE WHEN v_day < 1 OR v_day > 31;
    BEGIN
      v_date := make_date(NEW.year, NEW.month, v_day);
    EXCEPTION WHEN others THEN
      CONTINUE;
    END;
    CONTINUE WHEN v_date > v_today OR v_date < v_today - GREATEST(s.lookback_days, 0);

    v_units := public.pncons_zalo_num(d->>'workUnits');
    v_ot := public.pncons_zalo_num(d->>'otHours');
    CONTINUE WHEN v_units <= 0 AND v_ot <= 0;

    od := v_old -> k;
    CONTINUE WHEN od IS NOT NULL
      AND public.pncons_zalo_num(od->>'workUnits') = v_units
      AND public.pncons_zalo_num(od->>'otHours') = v_ot;

    v_count := v_count + 1;
    IF v_count <= 8 THEN
      v_status := CASE d->>'statusType'
        WHEN 'FULL' THEN 'Đủ Công'
        WHEN 'HALF' THEN 'Nửa Công'
        WHEN 'LATE' THEN 'Đi Muộn'
        WHEN 'OT_ONLY' THEN 'Chỉ Tăng Ca'
        WHEN 'LEAVE' THEN 'Nghỉ Phép'
        WHEN 'ABSENT' THEN 'Vắng Mặt'
        ELSE CASE
          WHEN v_units >= 1 THEN 'Đủ Công'
          WHEN v_units > 0 THEN 'Nửa Công'
          ELSE 'Chỉ Tăng Ca'
        END
      END;
      IF v_units > 0 AND v_units <> 1 AND v_units <> 0.5 THEN
        v_status := v_status || ' (' || trim_scale(v_units)::text || ' công)';
      END IF;
      IF d->>'shiftType' = 'NIGHT' THEN v_status := v_status || ' - Ca Đêm'; END IF;

      v_n := 1;
      v_line := v_n || '. Tên Nhân Viên : ' || v_name || ' (' || NEW.worker_code || ')';
      v_n := v_n + 1;
      v_line := v_line || chr(10) || v_n || '. Ngày Làm Việc : ' || to_char(v_date, 'DD/MM/YYYY');
      v_n := v_n + 1;
      v_line := v_line || chr(10) || v_n || '. Tình Trạng : ' || v_status;
      IF v_ot > 0 THEN
        v_n := v_n + 1;
        v_line := v_line || chr(10) || v_n || '. Số giờ tăng ca : ' || trim_scale(v_ot)::text || ' giờ';
      END IF;
      IF v_project <> '' THEN
        v_n := v_n + 1;
        v_line := v_line || chr(10) || v_n || '. Dự án : ' || v_project;
      END IF;
      v_lines := v_lines || v_line;
    END IF;
  END LOOP;

  IF v_count = 0 THEN
    RETURN NULL;
  END IF;
  IF v_count > 8 THEN
    v_lines := v_lines || ('... và ' || (v_count - 8) || ' ngày khác');
  END IF;

  v_msg := array_to_string(v_lines, chr(10) || chr(10));

  PERFORM public.pncons_zalo_send(v_msg);
  RETURN NULL;
EXCEPTION WHEN others THEN
  -- Không bao giờ để lỗi báo Zalo làm hỏng việc lưu chấm công.
  RAISE WARNING '[PNCONS Zalo] Không gửi được báo chấm công: %', SQLERRM;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_pncons_notify_seasonal_attendance ON public.attendance_records;
CREATE TRIGGER trg_pncons_notify_seasonal_attendance
  AFTER INSERT OR UPDATE OF attendance_data ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.pncons_notify_seasonal_attendance();

-- 4. Trợ giúp lấy chat_id: hỏi Zalo Bot những tin nhắn gần nhất mà bot nhận được.
--    Bước A: SELECT public.pncons_zalo_check_updates();   (bot chờ tin trong 45 giây)
--    Bước B: NGAY SAU bước A, nhắn 1 tin cho bot trên Zalo (trong vòng 45 giây).
--    Bước C: đợi vài giây rồi chạy SELECT * FROM public.pncons_zalo_recent_chats();
--    Nếu ra lỗi 408 (Request timeout) là bot không nhận được tin nào trong 45 giây: làm lại A, B, C.
CREATE OR REPLACE FUNCTION public.pncons_zalo_check_updates() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_token text;
  v_base text;
BEGIN
  SELECT btrim(bot_token), rtrim(api_base, '/') INTO v_token, v_base FROM public.pncons_zalo_bot_settings WHERE id = 1;
  IF v_token IS NULL OR v_token = '' THEN
    RAISE EXCEPTION 'Chưa điền Bot Token. Chạy: UPDATE public.pncons_zalo_bot_settings SET bot_token = ''...'' WHERE id = 1;';
  END IF;
  RETURN net.http_post(
    url := v_base || '/bot' || v_token || '/getUpdates',
    body := '{"timeout": 45}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 55000
  );
END;
$$;
REVOKE ALL ON FUNCTION public.pncons_zalo_check_updates() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.pncons_zalo_recent_chats()
RETURNS TABLE (chat_id text, loai text, nguoi_gui text, tin_nhan text, ket_qua_goc text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  r record;
  j jsonb;
  res jsonb;
  item jsonb;
  msg jsonb;
BEGIN
  SELECT * INTO r FROM net._http_response ORDER BY id DESC LIMIT 1;
  IF NOT FOUND THEN
    ket_qua_goc := 'Chưa có phản hồi. Nếu vừa chạy check_updates thì đợi thêm (tối đa 45 giây) rồi chạy lại lệnh này.';
    RETURN NEXT; RETURN;
  END IF;
  BEGIN
    j := r.content::jsonb;
  EXCEPTION WHEN others THEN
    ket_qua_goc := left(COALESCE(r.content, r.error_msg, ''), 500);
    RETURN NEXT; RETURN;
  END;
  res := j -> 'result';
  IF res IS NULL OR jsonb_typeof(res) NOT IN ('array', 'object') THEN
    ket_qua_goc := left(j::text, 500);
    RETURN NEXT; RETURN;
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(res) = 'array' THEN res ELSE jsonb_build_array(res) END) LOOP
    msg := COALESCE(item -> 'message', item);
    chat_id := msg #>> '{chat,id}';
    loai := msg #>> '{chat,chat_type}';
    nguoi_gui := COALESCE(msg #>> '{from,display_name}', msg #>> '{from,id}');
    tin_nhan := left(msg ->> 'text', 100);
    ket_qua_goc := NULL;
    IF chat_id IS NOT NULL THEN RETURN NEXT; END IF;
  END LOOP;
  IF chat_id IS NULL THEN
    loai := NULL; nguoi_gui := NULL; tin_nhan := NULL;
    ket_qua_goc := 'Bot chưa nhận tin nào. Hãy nhắn 1 tin cho bot (hoặc @nhắc bot trong nhóm) rồi làm lại bước A. ' || left(j::text, 300);
    RETURN NEXT;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.pncons_zalo_recent_chats() FROM PUBLIC, anon, authenticated;

-- =====================================================================
-- GỠ BÁO ZALO (chỉ chạy khi muốn bỏ hẳn tính năng):
-- DROP TRIGGER IF EXISTS trg_pncons_notify_seasonal_attendance ON public.attendance_records;
-- DROP FUNCTION IF EXISTS public.pncons_notify_seasonal_attendance();
-- =====================================================================
