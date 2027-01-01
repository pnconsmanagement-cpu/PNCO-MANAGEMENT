-- =====================================================================
-- 0. QUẢN LÝ HỒ SƠ NHÂN SỰ  (sheet 0.1 Hồ Sơ • 0.2 Cảnh Báo Hết Hạn • 0.3 Kiểm Tra Vào Dự Án)
--
-- Hướng dẫn: Supabase Dashboard -> SQL Editor -> dán toàn bộ file này -> RUN.
-- Chạy lại nhiều lần cũng không sao: chỉ TẠO bảng / cột / chỉ mục còn thiếu,
-- không xóa và không sửa dữ liệu đang có.
--
-- Thiết kế:
--   hr_document_types        Danh mục loại giấy tờ (CCCD, Thẻ an toàn, HĐLĐ, Bảo hiểm 24/7, Chứng chỉ xe nâng...)
--   hr_person_profiles       Thông tin bổ sung của 1 người (ngày sinh, địa chỉ, liên hệ khẩn cấp)
--   hr_documents             MỖI giấy tờ là 1 dòng (số, ngày cấp, ngày hết hạn, nơi cấp, link file scan).
--                            Gia hạn = thêm dòng mới, dòng cũ giữ lại làm lịch sử (cột replaced_by trỏ tới bản mới)
--   hr_document_files        Ảnh / file đính kèm của giấy tờ (CCCD mặt trước, mặt sau...).
--                            File thật nằm trên Google Drive: thư mục đặt ở mục 0.4 / "<STT>. <HỌ TÊN>" /
--                            Bảng này chỉ giữ tên file + link Drive (Supabase không chứa ảnh CCCD)
--   hr_project_requirements  Giấy tờ bắt buộc + cài đặt kiểm tra của từng dự án (1 dòng / dự án)
--   hr_settings              Cài đặt chung (link thư mục Google Drive lưu hồ sơ)
--   hr_save_person(...)      Hàm lưu hồ sơ 1 người trong 1 giao dịch, chặn 2 máy đè dữ liệu của nhau
--   hr_v_expiring_items      View: mọi giấy tờ + HĐLĐ chính thức có ngày hết hạn, kèm số ngày còn lại
--
-- Nhân sự vẫn nằm ở bảng employees (chính thức) và seasonal_workers (thời vụ).
-- Hồ sơ gắn với người qua cặp (person_type, person_id) = ('PERMANENT', employees.id) hoặc ('SEASONAL', seasonal_workers.id).
-- Không dùng khóa ngoại tới 2 bảng đó vì 1 cột không trỏ được tới 2 bảng; app tự kiểm tra.
-- Giấy tờ bị xóa trên app chỉ được đánh dấu is_deleted = true (xóa mềm) để không mất dữ liệu.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. DANH MỤC LOẠI GIẤY TỜ
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_document_types (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  has_expiry BOOLEAN NOT NULL DEFAULT true,
  default_validity_months INTEGER,           -- gợi ý thời hạn (vd: khám sức khỏe 12 tháng)
  sort_order INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.hr_document_types (code, name, short_name, has_expiry, default_validity_months, sort_order) VALUES
  ('CCCD',             'Căn cước công dân (mặt trước + mặt sau)',          'CCCD',            true,  NULL, 10),
  ('HDLD',             'Hợp đồng lao động',                                'HĐLĐ',            true,  NULL, 20),
  ('KHAM_SUC_KHOE',    'Giấy khám sức khỏe',                               'Khám SK',         true,  12,   30),
  ('THE_AT_HAN_CAT',   'Thẻ an toàn hàn cắt',                              'Thẻ AT hàn cắt',  true,  24,   40),
  ('THE_AT_TREN_CAO',  'Thẻ an toàn làm việc trên cao',                    'Thẻ AT trên cao', true,  24,   50),
  ('CC_XE_NANG',       'Chứng chỉ vận hành xe nâng',                       'CC xe nâng',      true,  NULL, 60),
  ('BAO_HIEM_24_7',    'Bảo hiểm tai nạn 24/7',                            'BH 24/7',         true,  12,   70),
  ('CHUNG_CHI_NGHE',   'Chứng chỉ nghề khác (điện, giàn giáo...)',        'CC nghề',         true,  NULL, 80),
  ('KHAC',             'Giấy tờ khác',                                     'Khác',            true,  NULL, 90)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. THÔNG TIN BỔ SUNG CỦA TỪNG NGƯỜI
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_person_profiles (
  id TEXT PRIMARY KEY,                                   -- 'PERMANENT:<employees.id>' hoặc 'SEASONAL:<seasonal_workers.id>'
  person_type TEXT NOT NULL CHECK (person_type IN ('PERMANENT', 'SEASONAL')),
  person_id TEXT NOT NULL,
  person_code TEXT,                                      -- chép mã/họ tên để đọc trực tiếp trên Supabase cho dễ
  person_name TEXT,
  date_of_birth DATE,
  address TEXT,
  emergency_contact TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT,                                       -- tên đăng nhập người sửa cuối
  CONSTRAINT hr_person_profiles_person_uniq UNIQUE (person_type, person_id),
  CONSTRAINT hr_person_profiles_id_matches CHECK (id = person_type || ':' || person_id)
);

-- ---------------------------------------------------------------------
-- 3. GIẤY TỜ (MỖI GIẤY TỜ 1 DÒNG)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_documents (
  id TEXT PRIMARY KEY,
  person_type TEXT NOT NULL CHECK (person_type IN ('PERMANENT', 'SEASONAL')),
  person_id TEXT NOT NULL,
  person_code TEXT,
  person_name TEXT,
  doc_type TEXT NOT NULL REFERENCES public.hr_document_types(code) ON UPDATE CASCADE,
  doc_name TEXT,                                         -- tên cụ thể, vd "Chứng chỉ xe nâng 3 tấn"
  doc_number TEXT,
  issue_date DATE,
  expiry_date DATE,                                      -- NULL = không thời hạn
  issued_by TEXT,
  file_url TEXT,
  note TEXT,
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT,
  CONSTRAINT hr_documents_dates_ok CHECK (expiry_date IS NULL OR issue_date IS NULL OR expiry_date >= issue_date)
);

-- Gia hạn: bản cũ trỏ tới bản mới thay thế nó (NULL = bản đang dùng)
ALTER TABLE public.hr_documents ADD COLUMN IF NOT EXISTS replaced_by TEXT REFERENCES public.hr_documents(id);

CREATE INDEX IF NOT EXISTS idx_hr_documents_person ON public.hr_documents (person_type, person_id) WHERE NOT is_deleted;
CREATE INDEX IF NOT EXISTS idx_hr_documents_expiry ON public.hr_documents (expiry_date) WHERE NOT is_deleted AND expiry_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hr_documents_type ON public.hr_documents (doc_type) WHERE NOT is_deleted;

-- ---------------------------------------------------------------------
-- 3b. ẢNH / FILE ĐÍNH KÈM CỦA GIẤY TỜ (file nằm trên Google Drive, ở đây chỉ lưu link)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_document_files (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES public.hr_documents(id),
  side TEXT NOT NULL DEFAULT 'PAGE' CHECK (side IN ('FRONT', 'BACK', 'PAGE')),  -- mặt trước / mặt sau / trang
  drive_file_id TEXT,
  drive_url TEXT NOT NULL,
  file_name TEXT,
  mime_type TEXT,
  size_bytes BIGINT,
  is_deleted BOOLEAN NOT NULL DEFAULT false,              -- gỡ khỏi app: file trên Drive vẫn giữ nguyên
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_hr_document_files_doc ON public.hr_document_files (document_id) WHERE NOT is_deleted;

-- ---------------------------------------------------------------------
-- 4. YÊU CẦU HỒ SƠ CỦA TỪNG DỰ ÁN (1 dòng / 1 dự án, id = projects.id)
--    Không đặt khóa ngoại tới projects để thao tác khôi phục / đồng bộ dự án không làm mất cài đặt này.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_project_requirements (
  id TEXT PRIMARY KEY,                                   -- = projects.id
  project_code TEXT,
  project_name TEXT,
  required_doc_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],  -- mã trong hr_document_types
  require_contract BOOLEAN NOT NULL DEFAULT true,        -- phải có HĐLĐ còn hiệu lực
  valid_until_project_end BOOLEAN NOT NULL DEFAULT false,-- giấy tờ phải còn hạn tới ngày kết thúc dự án
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

-- Chặn lưu mã giấy tờ không có trong danh mục
CREATE OR REPLACE FUNCTION public.hr_check_required_doc_types() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  bad TEXT;
BEGIN
  SELECT t INTO bad
  FROM unnest(COALESCE(NEW.required_doc_types, ARRAY[]::TEXT[])) AS t
  WHERE NOT EXISTS (SELECT 1 FROM public.hr_document_types d WHERE d.code = t)
  LIMIT 1;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'Loại giấy tờ không có trong danh mục hr_document_types: %', bad;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_hr_check_required_doc_types ON public.hr_project_requirements;
CREATE TRIGGER trg_hr_check_required_doc_types BEFORE INSERT OR UPDATE ON public.hr_project_requirements
  FOR EACH ROW EXECUTE FUNCTION public.hr_check_required_doc_types();

-- ---------------------------------------------------------------------
-- 4b. LƯU HỒ SƠ 1 NGƯỜI TRONG 1 GIAO DỊCH
--     App gọi hàm này khi bấm "Lưu hồ sơ": thông tin bổ sung + mọi giấy tờ được ghi cùng lúc,
--     lỗi giữa chừng thì không ghi gì cả.
--     p_expected: phiên bản (updated_at) app đã tải về, dạng {"profile": "...", "docs": {"<id>": "..."}}.
--     Nếu máy khác đã sửa đúng hồ sơ / giấy tờ đó sau khi máy này tải về -> KHÔNG ghi, trả về conflict
--     để người dùng tải lại, tránh 2 máy đè mất dữ liệu của nhau.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hr_save_person(
  p_person_type TEXT,
  p_person_id TEXT,
  p_person_code TEXT,
  p_person_name TEXT,
  p_profile JSONB,
  p_documents JSONB,
  p_deleted_ids TEXT[],
  p_expected JSONB,
  p_updated_by TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_key TEXT := p_person_type || ':' || p_person_id;
  v_cur TIMESTAMPTZ;
  v_exp TEXT;
  v_doc JSONB;
  v_id TEXT;
  v_owner TEXT;
  v_conflicts TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_person_type NOT IN ('PERMANENT', 'SEASONAL') OR COALESCE(btrim(p_person_id), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'message', 'Thiếu thông tin nhân sự.');
  END IF;

  -- Khóa hồ sơ người này trong lúc lưu (2 máy bấm Lưu cùng lúc sẽ xếp hàng)
  PERFORM pg_advisory_xact_lock(hashtext('hr_person:' || v_key));

  -- 1) Kiểm tra xung đột
  SELECT updated_at INTO v_cur FROM public.hr_person_profiles WHERE id = v_key;
  v_exp := p_expected->>'profile';
  IF p_profile IS NOT NULL AND v_cur IS NOT NULL AND (v_exp IS NULL OR v_cur <> v_exp::timestamptz) THEN
    v_conflicts := v_conflicts || 'Thông tin bổ sung';
  END IF;

  FOR v_doc IN SELECT * FROM jsonb_array_elements(COALESCE(p_documents, '[]'::jsonb))
  LOOP
    v_id := v_doc->>'id';
    SELECT updated_at, person_type || ':' || person_id INTO v_cur, v_owner FROM public.hr_documents WHERE id = v_id;
    IF FOUND THEN
      IF v_owner <> v_key THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Mã giấy tờ ' || v_id || ' thuộc người khác.');
      END IF;
      v_exp := p_expected->'docs'->>v_id;
      IF v_exp IS NULL OR v_cur <> v_exp::timestamptz THEN
        v_conflicts := v_conflicts || COALESCE(NULLIF(v_doc->>'doc_name', ''), v_doc->>'doc_type');
      END IF;
    END IF;
  END LOOP;

  -- Gia hạn: bản cũ phải chưa bị ai gia hạn trước (tránh 2 máy cùng gia hạn ra 2 bản)
  FOR v_doc IN SELECT * FROM jsonb_array_elements(COALESCE(p_documents, '[]'::jsonb))
  LOOP
    IF COALESCE(v_doc->>'replaces_id', '') <> '' AND EXISTS (
      SELECT 1 FROM public.hr_documents
       WHERE id = v_doc->>'replaces_id' AND replaced_by IS NOT NULL AND replaced_by <> v_doc->>'id'
    ) THEN
      v_conflicts := v_conflicts || ('Gia hạn ' || COALESCE(NULLIF(v_doc->>'doc_name', ''), v_doc->>'doc_type'));
    END IF;
  END LOOP;

  FOREACH v_id IN ARRAY COALESCE(p_deleted_ids, ARRAY[]::TEXT[])
  LOOP
    SELECT updated_at INTO v_cur FROM public.hr_documents
      WHERE id = v_id AND person_type = p_person_type AND person_id = p_person_id AND NOT is_deleted;
    IF FOUND THEN
      v_exp := p_expected->'docs'->>v_id;
      IF v_exp IS NULL OR v_cur <> v_exp::timestamptz THEN
        v_conflicts := v_conflicts || ('Giấy tờ bị xóa ' || v_id);
      END IF;
    END IF;
  END LOOP;

  IF array_length(v_conflicts, 1) > 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'conflict', true,
      'message', 'Hồ sơ này vừa được máy khác sửa (' || array_to_string(v_conflicts, ', ') || '). Bấm Tải lại để xem bản mới rồi sửa lại.'
    );
  END IF;

  -- 2) Ghi thông tin bổ sung
  IF p_profile IS NOT NULL THEN
    INSERT INTO public.hr_person_profiles AS t
      (id, person_type, person_id, person_code, person_name, date_of_birth, address, emergency_contact, note, updated_by)
    VALUES (
      v_key, p_person_type, p_person_id, p_person_code, p_person_name,
      NULLIF(p_profile->>'date_of_birth', '')::date,
      NULLIF(p_profile->>'address', ''),
      NULLIF(p_profile->>'emergency_contact', ''),
      NULLIF(p_profile->>'note', ''),
      p_updated_by
    )
    ON CONFLICT (id) DO UPDATE SET
      person_code = EXCLUDED.person_code,
      person_name = EXCLUDED.person_name,
      date_of_birth = EXCLUDED.date_of_birth,
      address = EXCLUDED.address,
      emergency_contact = EXCLUDED.emergency_contact,
      note = EXCLUDED.note,
      updated_by = EXCLUDED.updated_by;
  END IF;

  -- 3) Ghi giấy tờ
  FOR v_doc IN SELECT * FROM jsonb_array_elements(COALESCE(p_documents, '[]'::jsonb))
  LOOP
    INSERT INTO public.hr_documents AS t
      (id, person_type, person_id, person_code, person_name, doc_type, doc_name, doc_number,
       issue_date, expiry_date, issued_by, file_url, note, is_deleted, updated_by)
    VALUES (
      v_doc->>'id', p_person_type, p_person_id, p_person_code, p_person_name,
      v_doc->>'doc_type',
      NULLIF(v_doc->>'doc_name', ''),
      NULLIF(v_doc->>'doc_number', ''),
      NULLIF(v_doc->>'issue_date', '')::date,
      NULLIF(v_doc->>'expiry_date', '')::date,
      NULLIF(v_doc->>'issued_by', ''),
      NULLIF(v_doc->>'file_url', ''),
      NULLIF(v_doc->>'note', ''),
      false,
      p_updated_by
    )
    ON CONFLICT (id) DO UPDATE SET
      person_code = EXCLUDED.person_code,
      person_name = EXCLUDED.person_name,
      doc_type = EXCLUDED.doc_type,
      doc_name = EXCLUDED.doc_name,
      doc_number = EXCLUDED.doc_number,
      issue_date = EXCLUDED.issue_date,
      expiry_date = EXCLUDED.expiry_date,
      issued_by = EXCLUDED.issued_by,
      file_url = EXCLUDED.file_url,
      note = EXCLUDED.note,
      is_deleted = false,
      updated_by = EXCLUDED.updated_by;

    -- Gia hạn: đánh dấu bản cũ đã được bản này thay thế
    IF COALESCE(v_doc->>'replaces_id', '') <> '' THEN
      UPDATE public.hr_documents
         SET replaced_by = v_doc->>'id', updated_by = p_updated_by
       WHERE id = v_doc->>'replaces_id' AND person_type = p_person_type AND person_id = p_person_id AND id <> v_doc->>'id';
    END IF;

    -- Ảnh / file đính kèm mới
    INSERT INTO public.hr_document_files (id, document_id, side, drive_file_id, drive_url, file_name, mime_type, size_bytes, updated_by)
    SELECT f->>'id', v_doc->>'id', COALESCE(NULLIF(f->>'side', ''), 'PAGE'), NULLIF(f->>'drive_file_id', ''), f->>'drive_url',
           NULLIF(f->>'file_name', ''), NULLIF(f->>'mime_type', ''), NULLIF(f->>'size_bytes', '')::bigint, p_updated_by
    FROM jsonb_array_elements(COALESCE(v_doc->'new_files', '[]'::jsonb)) AS f
    ON CONFLICT (id) DO NOTHING;

    -- File bị gỡ khỏi giấy tờ (xóa mềm)
    UPDATE public.hr_document_files
       SET is_deleted = true, updated_by = p_updated_by
     WHERE document_id = v_doc->>'id'
       AND id IN (SELECT jsonb_array_elements_text(COALESCE(v_doc->'deleted_file_ids', '[]'::jsonb)));
  END LOOP;

  -- 4) Xóa mềm giấy tờ đã bỏ
  UPDATE public.hr_documents
     SET is_deleted = true, updated_by = p_updated_by
   WHERE id = ANY(COALESCE(p_deleted_ids, ARRAY[]::TEXT[]))
     AND person_type = p_person_type AND person_id = p_person_id AND NOT is_deleted;

  -- 5) Trả về bản mới nhất của người này để app hiển thị
  RETURN jsonb_build_object(
    'ok', true,
    'profile', (SELECT to_jsonb(p) FROM public.hr_person_profiles p WHERE p.id = v_key),
    'documents', COALESCE((
      SELECT jsonb_agg(to_jsonb(d) ORDER BY d.created_at)
      FROM public.hr_documents d
      WHERE d.person_type = p_person_type AND d.person_id = p_person_id AND NOT d.is_deleted
    ), '[]'::jsonb),
    'files', COALESCE((
      SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at)
      FROM public.hr_document_files f
      JOIN public.hr_documents d ON d.id = f.document_id
      WHERE d.person_type = p_person_type AND d.person_id = p_person_id AND NOT d.is_deleted AND NOT f.is_deleted
    ), '[]'::jsonb)
  );
END
$$;

-- ---------------------------------------------------------------------
-- 5. TỰ CẬP NHẬT updated_at KHI SỬA
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hr_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['hr_document_types', 'hr_person_profiles', 'hr_documents', 'hr_document_files', 'hr_project_requirements'])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_hr_updated_at ON public.%I;', tbl);
    EXECUTE format('CREATE TRIGGER trg_hr_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.hr_set_updated_at();', tbl);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------
-- 6. LỊCH SỬ THAY ĐỔI: nếu đã chạy supabase_history.sql thì hồ sơ cũng được lưu bản cũ 90 ngày
-- ---------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pncons_log_history') THEN
    FOR tbl IN SELECT unnest(ARRAY['hr_person_profiles', 'hr_documents', 'hr_document_files', 'hr_project_requirements'])
    LOOP
      EXECUTE format('DROP TRIGGER IF EXISTS trg_pncons_history ON public.%I;', tbl);
      EXECUTE format('CREATE TRIGGER trg_pncons_history AFTER UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pncons_log_history();', tbl);
    END LOOP;
  END IF;
END
$$;

-- ---------------------------------------------------------------------
-- 7. VIEW CẢNH BÁO HẾT HẠN (để xem / lọc nhanh ngay trong Supabase)
--    Ví dụ: SELECT * FROM hr_v_expiring_items WHERE days_left <= 30 ORDER BY days_left;
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.hr_parse_vn_date(s TEXT) RETURNS DATE
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF s IS NULL OR btrim(s) = '' THEN RETURN NULL; END IF;
  IF s ~ '^\d{4}-\d{1,2}-\d{1,2}' THEN RETURN to_date(substr(s, 1, 10), 'YYYY-MM-DD'); END IF;
  IF s ~ '^\d{1,2}/\d{1,2}/\d{4}$' THEN RETURN to_date(s, 'DD/MM/YYYY'); END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$$;

-- Bảng employees trên từng máy chủ có thể thiếu vài cột (contract_type, contract_number...),
-- nên view được dựng theo các cột thực sự có: cột nào thiếu thì để trống, không báo lỗi.
DROP VIEW IF EXISTS public.hr_v_expiring_items;

DO $$
DECLARE
  has_cols text[];
  doc_part text;
  contract_part text := '';
  col_type text;
  col_number text;
  col_code text;
  col_name text;
  status_filter text;
BEGIN
  SELECT COALESCE(array_agg(column_name::text), ARRAY[]::text[]) INTO has_cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'employees';

  doc_part := $q$
SELECT
  'DOC'::text AS source,
  d.id AS item_id,
  d.person_type,
  d.person_id,
  d.person_code,
  d.person_name,
  d.doc_type,
  COALESCE(NULLIF(d.doc_name, ''), t.name) AS item_name,
  d.doc_number AS item_number,
  d.expiry_date,
  (d.expiry_date - CURRENT_DATE) AS days_left
FROM public.hr_documents d
JOIN public.hr_document_types t ON t.code = d.doc_type
WHERE NOT d.is_deleted AND d.replaced_by IS NULL AND d.expiry_date IS NOT NULL$q$;

  -- Chỉ thêm phần HĐLĐ từ bảng employees khi bảng có id và contract_end_date
  IF 'id' = ANY(has_cols) AND 'contract_end_date' = ANY(has_cols) THEN
    col_type   := CASE WHEN 'contract_type'   = ANY(has_cols) THEN $c$COALESCE(NULLIF(e.contract_type::text, ''), 'Hợp đồng lao động')$c$ ELSE $c$'Hợp đồng lao động'::text$c$ END;
    col_number := CASE WHEN 'contract_number' = ANY(has_cols) THEN 'e.contract_number::text' ELSE 'NULL::text' END;
    col_code   := CASE WHEN 'code'            = ANY(has_cols) THEN 'e.code::text' ELSE 'NULL::text' END;
    col_name   := CASE WHEN 'name'            = ANY(has_cols) THEN 'e.name::text' ELSE 'NULL::text' END;
    status_filter := CASE WHEN 'status' = ANY(has_cols) THEN $c$COALESCE(e.status::text, 'ACTIVE') <> 'RESIGNED' AND $c$ ELSE '' END;

    contract_part := format($q$
UNION ALL
SELECT
  'CONTRACT'::text,
  e.id::text,
  'PERMANENT'::text,
  e.id::text,
  %s,
  %s,
  'HDLD'::text,
  %s,
  %s,
  public.hr_parse_vn_date(e.contract_end_date::text),
  (public.hr_parse_vn_date(e.contract_end_date::text) - CURRENT_DATE)
FROM public.employees e
WHERE %spublic.hr_parse_vn_date(e.contract_end_date::text) IS NOT NULL$q$,
      col_code, col_name, col_type, col_number, status_filter);
  END IF;

  EXECUTE 'CREATE VIEW public.hr_v_expiring_items WITH (security_invoker = true) AS ' || doc_part || contract_part;
END
$$;

-- ---------------------------------------------------------------------
-- 8. QUYỀN TRUY CẬP (giống các bảng khác của app: app dùng anon key)
-- ---------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['hr_document_types', 'hr_person_profiles', 'hr_documents', 'hr_document_files', 'hr_project_requirements'])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "Public access to %I" ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE POLICY "Public access to %I" ON public.%I FOR ALL TO anon USING (true) WITH CHECK (true);', tbl, tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO anon;', tbl);
  END LOOP;
END
$$;

GRANT SELECT ON public.hr_v_expiring_items TO anon;
GRANT EXECUTE ON FUNCTION public.hr_parse_vn_date(TEXT) TO anon;
GRANT EXECUTE ON FUNCTION public.hr_save_person(TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT[], JSONB, TEXT) TO anon;

-- Realtime: máy khác thấy thay đổi hồ sơ ngay
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN SELECT unnest(ARRAY['hr_person_profiles', 'hr_documents', 'hr_document_files', 'hr_project_requirements'])
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------
-- 9. CÀI ĐẶT LƯU HỒ SƠ (link thư mục Google Drive, đặt ở mục 0.4 trong app)
-- ---------------------------------------------------------------------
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

-- Bảo PostgREST nạp lại cấu trúc bảng mới ngay (không phải chờ)
NOTIFY pgrst, 'reload schema';
