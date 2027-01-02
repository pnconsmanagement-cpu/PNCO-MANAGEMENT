-- =====================================================================
-- KHÓA DỮ LIỆU: khóa công khai (anon) trong link chấm công cũ KHÔNG đọc và KHÔNG ghi thẳng được gì nữa.
--   * Nhân viên: vẫn dùng link cũ. Lần đầu trên mỗi máy nhập 6 số cuối CCCD, sau đó máy chủ chỉ đưa và chỉ nhận
--     dữ liệu của đúng người đó.
--   * Quản lý: dùng app như cũ sau khi đăng nhập.
--
-- CHẠY SAU CÙNG, khi đã: (1) cài SUPABASE_SECRET_KEY trên Vercel, (2) Quản lý đã mở app bản mới và đăng nhập,
-- (3) đã điền số CCCD cho những người còn thiếu (câu lệnh xem danh sách nằm ở cuối file).
-- File tự kiểm tra (1) và (2), thiếu thì báo lỗi và KHÔNG thay đổi gì.
--
-- An toàn:
--   * Không sửa, không xóa dòng dữ liệu nào. Chỉ đổi quyền truy cập.
--   * Trước khi khóa, chép toàn bộ các bảng sang vùng riêng pncons_sao_luu_<ngày giờ> (app không đọc được vùng này).
--   * Chạy lại nhiều lần không sao. Nếu sau này chạy thêm file SQL khác có dòng "TO anon" thì chạy lại file này.
--   * Mở lại như cũ: chạy file supabase_mo_khoa_du_lieu.sql.
--
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán toàn bộ file này -> Run.
-- =====================================================================
BEGIN;

-- ---------------------------------------------------------------------
-- 1. Kiểm tra điều kiện
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.company_config c,
      jsonb_array_elements(CASE WHEN jsonb_typeof(c.config_json::jsonb->'users') = 'array' THEN c.config_json::jsonb->'users' ELSE '[]'::jsonb END) u
    WHERE c.id = 'app_users' AND u->>'role' = 'ADMIN' AND COALESCE(u->>'active', 'true') <> 'false'
  ) THEN
    RAISE EXCEPTION 'CHƯA KHÓA: app chưa có tài khoản Quản trị nào. Mở app, tạo tài khoản Quản trị rồi chạy lại file này.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.users
    WHERE raw_app_meta_data->>'pncons_role' = 'quanly' AND last_sign_in_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'CHƯA KHÓA: chưa có Quản lý nào đăng nhập được qua máy chủ. Kiểm tra SUPABASE_SECRET_KEY trên Vercel, mở app và đăng nhập, đợi 1 phút rồi chạy lại file này.';
  END IF;
END
$$;

-- ---------------------------------------------------------------------
-- 2. Sao lưu các bảng (trừ nhật ký data_history, bảng này vốn chỉ ghi thêm)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  khu text := 'pncons_sao_luu_' || to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYYMMDD_HH24MISS');
  t record;
BEGIN
  IF to_regprocedure('public.pncons_la_quan_ly()') IS NOT NULL THEN
    RETURN; -- đã khóa trước đó, lần này chỉ chạy lại phần quyền
  END IF;
  EXECUTE format('CREATE SCHEMA %I', khu);
  EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', khu);
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'data_history'
  LOOP
    EXECUTE format('CREATE TABLE %I.%I AS TABLE public.%I', khu, t.tablename, t.tablename);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------
-- 3. Ai là Quản lý: dấu pncons_role nằm trong phiên do máy chủ của app cấp. Người tự đăng ký tài khoản không có dấu này.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pncons_la_quan_ly() RETURNS boolean
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb -> 'app_metadata' ->> 'pncons_role' = 'quanly', false)
$$;

-- Ghi lại quyền cũ để mở lại được
CREATE SCHEMA IF NOT EXISTS pncons_khoa;
REVOKE ALL ON SCHEMA pncons_khoa FROM PUBLIC;
CREATE TABLE IF NOT EXISTS pncons_khoa.quyen_cu (
  lenh text PRIMARY KEY,
  luc timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 4. Bảng: bỏ mọi quyền mở cho tất cả, thay bằng cùng quyền đó nhưng chỉ cho Quản lý
-- ---------------------------------------------------------------------
DO $$
DECLARE
  t record;
  p record;
  quyen text;
  cho_quan_ly CONSTANT text := '(SELECT public.pncons_la_quan_ly())';
BEGIN
  FOR t IN
    SELECT c.oid, c.relname, c.relrowsecurity
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  LOOP
    -- Bảng chưa bật RLS nhưng anon đang dùng được: bật, và cho Quản lý dùng đủ
    IF NOT t.relrowsecurity THEN
      INSERT INTO pncons_khoa.quyen_cu (lenh) VALUES (format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', t.relname)) ON CONFLICT DO NOTHING;
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
      IF has_table_privilege('anon', t.oid, 'SELECT') THEN
        EXECUTE format('DROP POLICY IF EXISTS "quanly ALL" ON public.%I', t.relname);
        EXECUTE format('CREATE POLICY "quanly ALL" ON public.%I FOR ALL TO authenticated USING (%s) WITH CHECK (%s)', t.relname, cho_quan_ly, cho_quan_ly);
      END IF;
    END IF;

    FOR p IN
      SELECT * FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t.relname
        AND policyname NOT LIKE 'quanly %'
        AND roles && ARRAY['anon', 'public', 'authenticated']::name[]
    LOOP
      INSERT INTO pncons_khoa.quyen_cu (lenh) VALUES (
        format('CREATE POLICY %I ON public.%I AS %s FOR %s TO %s', p.policyname, t.relname, p.permissive, p.cmd,
          (SELECT string_agg(CASE WHEN r = 'public' THEN 'PUBLIC' ELSE quote_ident(r) END, ', ') FROM unnest(p.roles) r))
        || COALESCE(' USING (' || p.qual || ')', '') || COALESCE(' WITH CHECK (' || p.with_check || ')', '')
      ) ON CONFLICT DO NOTHING;
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t.relname);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'quanly ' || p.cmd, t.relname);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO authenticated', 'quanly ' || p.cmd, t.relname, p.cmd)
        || CASE WHEN p.cmd <> 'INSERT' THEN format(' USING (%s)', cho_quan_ly) ELSE '' END
        || CASE WHEN p.cmd IN ('ALL', 'INSERT', 'UPDATE') THEN format(' WITH CHECK (%s)', cho_quan_ly) ELSE '' END;
    END LOOP;

    FOREACH quyen IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']
    LOOP
      IF has_table_privilege('anon', t.oid, quyen) THEN
        INSERT INTO pncons_khoa.quyen_cu (lenh) VALUES (format('GRANT %s ON public.%I TO anon', quyen, t.relname)) ON CONFLICT DO NOTHING;
        EXECUTE format('GRANT %s ON public.%I TO authenticated', quyen, t.relname);
      END IF;
    END LOOP;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', t.relname);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------
-- 5. View, số thứ tự và hàm
-- ---------------------------------------------------------------------
DO $$
DECLARE
  o record;
BEGIN
  FOR o IN
    SELECT c.oid, c.relname, c.relkind FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'm', 'S')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
  LOOP
    IF o.relkind = 'S' THEN
      IF has_sequence_privilege('anon', o.oid, 'USAGE') THEN
        INSERT INTO pncons_khoa.quyen_cu (lenh) VALUES (format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO anon', o.relname)) ON CONFLICT DO NOTHING;
      END IF;
      EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon', o.relname);
      CONTINUE;
    END IF;
    IF has_table_privilege('anon', o.oid, 'SELECT') THEN
      INSERT INTO pncons_khoa.quyen_cu (lenh) VALUES (format('GRANT SELECT ON public.%I TO anon', o.relname)) ON CONFLICT DO NOTHING;
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', o.relname);
    IF o.relkind = 'v' THEN
      -- View đọc bảng bằng quyền của người hỏi, nên cũng chỉ Quản lý thấy dữ liệu
      EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', o.relname);
    ELSE
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', o.relname);
    END IF;
  END LOOP;

  FOR o IN
    SELECT p.oid::regprocedure::text AS ten, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_dung, p.prosecdef, p.oid
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
      AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    IF o.anon_dung THEN
      IF o.oid <> 'public.pncons_la_quan_ly()'::regprocedure THEN
        INSERT INTO pncons_khoa.quyen_cu (lenh) VALUES (format('GRANT EXECUTE ON FUNCTION %s TO anon', o.ten)) ON CONFLICT DO NOTHING;
      END IF;
      -- Hàm chạy bằng quyền chủ (SECURITY DEFINER) bỏ qua mọi chốt ở trên: chỉ máy chủ được gọi
      IF o.prosecdef THEN
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', o.ten);
      ELSE
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', o.ten);
      END IF;
    END IF;
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', o.ten);
    IF o.anon_dung THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', o.ten);
    END IF;
  END LOOP;
END
$$;

-- Bảng / hàm tạo thêm sau này không tự mở cho khóa công khai
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;

-- ---------------------------------------------------------------------
-- 6. Tự kiểm tra: khóa công khai còn đụng được bảng nào thì hủy toàn bộ
-- ---------------------------------------------------------------------
DO $$
DECLARE
  con_mo text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO con_mo
  FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
    AND has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE');
  IF con_mo IS NOT NULL THEN
    RAISE EXCEPTION 'CHƯA KHÓA: khóa công khai vẫn còn quyền ở: %. Không có gì bị thay đổi.', con_mo;
  END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT 'ĐÃ KHÓA. Bản sao lưu: ' || COALESCE((SELECT max(nspname) FROM pg_namespace WHERE nspname LIKE 'pncons_sao_luu_%'), '(không có)') AS ket_qua;

-- =====================================================================
-- XEM AI CHƯA CÓ SỐ CCCD (bôi đen riêng đoạn dưới, bỏ dấu -- ở đầu dòng, rồi Run). Không thay đổi gì.
-- SELECT code AS ma, name AS ho_ten FROM public.employees
--   WHERE length(regexp_replace(COALESCE(NULLIF(employee_data->>'idCard', ''), id_card, ''), '\D', '', 'g')) < 9
-- UNION ALL
-- SELECT code, name FROM public.seasonal_workers
--   WHERE length(regexp_replace(COALESCE(NULLIF(worker_data->>'idCard', ''), id_card, ''), '\D', '', 'g')) < 9
-- ORDER BY 1;
-- =====================================================================
