-- =====================================================================
-- CHẶN CÔNG NHÂN THỜI VỤ ĐÃ XÓA BỊ "SỐNG LẠI"
-- Mỗi khi 1 công nhân thời vụ bị xóa trên Cloud, app ghi nhớ vào bảng pncons_deleted_workers.
-- Sau đó, máy / tab / link nào còn giữ bản cũ của người đó cũng KHÔNG thể thêm lại người đó lên Cloud.
--   * Chặn theo ID của dòng đã xóa.
--   * Chặn theo Mã thợ + Họ tên trùng người đã xóa, nếu bản gửi lên là bản cũ (sửa trước lúc xóa).
-- Thêm người MỚI (kể cả dùng lại mã cũ cho người khác, hoặc nhập lại đúng người đó bằng nút Thêm) vẫn bình thường.
-- Nếu ghi trùng 1 mã / ID đang có thì vẫn cập nhật như cũ (không ảnh hưởng người đang làm).
-- An toàn: không đổi / xóa dữ liệu đang có. Chạy lại nhiều lần không sao.
-- Cách chạy: Supabase -> SQL Editor -> New query -> dán toàn bộ file -> Run.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.pncons_deleted_workers (
  worker_id TEXT PRIMARY KEY,
  worker_code TEXT,
  full_name TEXT,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pncons_deleted_workers_code ON public.pncons_deleted_workers(worker_code);

ALTER TABLE public.pncons_deleted_workers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read deleted workers" ON public.pncons_deleted_workers;
CREATE POLICY "Read deleted workers" ON public.pncons_deleted_workers FOR SELECT TO anon USING (true);
-- App được xóa dấu "đã xóa" (khi người dùng chủ động khôi phục người đó từ Lịch sử thay đổi)
DROP POLICY IF EXISTS "Clear deleted workers" ON public.pncons_deleted_workers;
CREATE POLICY "Clear deleted workers" ON public.pncons_deleted_workers FOR DELETE TO anon USING (true);
GRANT SELECT, DELETE ON public.pncons_deleted_workers TO anon;
REVOKE INSERT, UPDATE ON public.pncons_deleted_workers FROM anon;

CREATE OR REPLACE FUNCTION public.pncons_norm_name(n text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(btrim(regexp_replace(COALESCE(n, ''), '\s+', ' ', 'g')))
$$;

-- 1) Xóa công nhân -> ghi nhớ
CREATE OR REPLACE FUNCTION public.pncons_remember_deleted_worker() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.pncons_deleted_workers(worker_id, worker_code, full_name, deleted_at)
  VALUES (
    OLD.id::text,
    OLD.code,
    COALESCE(NULLIF(OLD.worker_data->>'fullName', ''), OLD.name),
    now()
  )
  ON CONFLICT (worker_id) DO UPDATE
    SET worker_code = EXCLUDED.worker_code,
        full_name = EXCLUDED.full_name,
        deleted_at = EXCLUDED.deleted_at;
  RETURN OLD;
END
$$;

DROP TRIGGER IF EXISTS trg_pncons_remember_deleted_worker ON public.seasonal_workers;
CREATE TRIGGER trg_pncons_remember_deleted_worker
  AFTER DELETE ON public.seasonal_workers
  FOR EACH ROW EXECUTE FUNCTION public.pncons_remember_deleted_worker();

-- 2) Thêm dòng mới -> nếu là người đã xóa (bản cũ) thì bỏ qua, không thêm
CREATE OR REPLACE FUNCTION public.pncons_block_deleted_worker() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  edited_ms numeric;
  t record;
BEGIN
  -- Dòng đang có (upsert = cập nhật) -> cho qua như bình thường
  IF EXISTS (SELECT 1 FROM public.seasonal_workers s WHERE s.id::text = NEW.id::text)
     OR (NEW.code IS NOT NULL AND NEW.code <> '' AND EXISTS (SELECT 1 FROM public.seasonal_workers s WHERE s.code = NEW.code)) THEN
    RETURN NEW;
  END IF;

  -- Đúng ID của dòng đã xóa -> chặn
  IF EXISTS (SELECT 1 FROM public.pncons_deleted_workers d WHERE d.worker_id = NEW.id::text) THEN
    RAISE WARNING 'pncons: chặn thêm lại công nhân đã xóa (id %)', NEW.id;
    RETURN NULL;
  END IF;

  -- Cùng mã + cùng họ tên với người đã xóa, và bản gửi lên được sửa TRƯỚC lúc xóa -> bản cũ -> chặn
  BEGIN
    edited_ms := NULLIF(NEW.worker_data->>'updatedAt', '')::numeric;
  EXCEPTION WHEN others THEN
    edited_ms := NULL;
  END;
  FOR t IN
    SELECT d.deleted_at FROM public.pncons_deleted_workers d
    WHERE d.worker_code = NEW.code
      AND public.pncons_norm_name(d.full_name) =
          public.pncons_norm_name(COALESCE(NULLIF(NEW.worker_data->>'fullName', ''), NEW.name))
  LOOP
    IF edited_ms IS NULL OR edited_ms <= EXTRACT(EPOCH FROM t.deleted_at) * 1000 THEN
      RAISE WARNING 'pncons: chặn thêm lại công nhân đã xóa (mã %)', NEW.code;
      RETURN NULL;
    END IF;
  END LOOP;

  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_pncons_block_deleted_worker ON public.seasonal_workers;
CREATE TRIGGER trg_pncons_block_deleted_worker
  BEFORE INSERT ON public.seasonal_workers
  FOR EACH ROW EXECUTE FUNCTION public.pncons_block_deleted_worker();

-- =====================================================================
-- MUỐN CHO 1 NGƯỜI ĐÃ XÓA QUAY LẠI (bằng tay):
--   DELETE FROM public.pncons_deleted_workers WHERE worker_code = 'PNC-TV21';
-- GỠ HẲN TÍNH NĂNG:
--   DROP TRIGGER IF EXISTS trg_pncons_block_deleted_worker ON public.seasonal_workers;
--   DROP TRIGGER IF EXISTS trg_pncons_remember_deleted_worker ON public.seasonal_workers;
-- =====================================================================
