# HƯỚNG DẪN TRIỂN KHAI (DEPLOY) LÊN VERCEL & CẤU HÌNH SUPABASE
### CÔNG TY TNHH XÂY DỰNG - CƠ ĐIỆN PHÚC NGUYÊN (PNCONS)

Ứng dụng Quản lý Chấm công, Tính lương 3 nhóm nhân sự, Dự án, Tạm ứng và Báo cáo tài chính đã được cấu trúc hoàn chỉnh, sẵn sàng 100% để deploy lên **Vercel** và lưu trữ cơ sở dữ liệu trên **Supabase Cloud**.

---

## PHẦN 1: CẤU HÌNH CƠ SỞ DỮ LIỆU SUPABASE (8 BẢNG / SHEETS RIÊNG BIỆT)

### Bước 1: Tạo Project trên Supabase
1. Truy cập [https://supabase.com](https://supabase.com) và đăng nhập (hoặc đăng ký miễn phí bằng GitHub/Google).
2. Nhấn nút **New Project**.
3. Điền các thông tin:
   - **Name**: `PhucNguyen-Payroll-System` (hoặc tên tùy thích).
   - **Database Password**: Nhập mật khẩu quản trị và lưu lại cẩn thận.
   - **Region**: Chọn `Singapore (ap-southeast-1)` để có tốc độ truy cập nhanh nhất tại Việt Nam.
4. Nhấn **Create new project** và đợi khoảng 1-2 phút để Supabase khởi tạo hệ thống.

---

### Bước 2: Tạo tự động 8 Bảng (Sheets) bằng SQL Schema
1. Trong menu bên trái của Supabase Dashboard, chọn biểu tượng **SQL Editor** (icon `>_`).
2. Nhấn **New query**.
3. Mở file `supabase_schema.sql` có sẵn trong mã nguồn dự án, copy toàn bộ nội dung và dán vào ô soạn thảo SQL của Supabase.
4. Nhấn nút **RUN** (màu xanh lá cây) ở góc dưới bên phải.
5. Khi thấy thông báo `Success. No rows returned`, toàn bộ 8 bảng dữ liệu riêng biệt đã được khởi tạo:
   - 🏢 `company_config`: Thông tin công ty Phúc Nguyên, kỳ lương, ngày công chuẩn 26 ngày, mẫu 02-LĐTL, Zalo OA.
   - 👥 `employees`: Danh sách nhân viên chính thức (Văn phòng, Kỹ sư chỉ huy, Ban giám đốc, chia 26 ngày).
   - 👷 `seasonal_workers`: Danh sách nhân lực thời vụ, thợ kỹ thuật công trình (lương tuần, chấm công ngày).
   - 🏗️ `team_workers`: Danh sách nhân viên tổ đội thi công (cai thầu, quân số, đơn giá khoán/ngày).
   - 📌 `projects`: Danh sách dự án & công trình (ngân sách nhân công, tiến độ, chi phí thực tế).
   - 📊 `payroll_records`: 4 Bản lương ghi nhận chi tiết theo tuần, theo tháng, theo quý, theo năm cho từng nhân viên.
   - 💳 `salary_advances`: Bản lương ứng / phiếu tạm ứng tiền lương theo từng nhân viên.
   - 📅 `attendance_records`: Bản chấm công chi tiết 31 ngày cho cả nhân viên chính thức, thời vụ và tổ đội.

---

### Bước 3: Lấy thông tin kết nối Supabase
1. Vào menu **Project Settings** (icon bánh răng ở góc dưới bên trái).
2. Chọn mục **API** (hoặc Data API).
3. Copy 2 thông số quan trọng sau:
   - **Project URL**: Ví dụ dạng `https://xyzabc12345.supabase.co`
   - **Project API Keys**: Copy khóa có nhãn `anon` / `public` (dạng chuỗi token dài bắt đầu bằng `eyJ...`).

---

## PHẦN 2: TRIỂN KHAI (DEPLOY) LÊN VERCEL

Dự án đã được tích hợp sẵn file `vercel.json` cấu hình Single-Page Application (SPA) Routing để không bị lỗi 404 khi người dùng chuyển tab hoặc làm mới trang (F5).

### Cách 1: Deploy qua GitHub (Khuyên dùng - Tự động cập nhật khi có code mới)
1. Đưa mã nguồn lên GitHub Repository của bạn.
2. Truy cập [https://vercel.com](https://vercel.com) và đăng nhập bằng tài khoản GitHub.
3. Nhấn **Add New...** -> **Project**.
4. Chọn kho mã nguồn (repository) vừa tạo và nhấn **Import**.
5. Trong phần **Environment Variables** (Biến môi trường), thêm 2 biến sau:
   - Key: `VITE_SUPABASE_URL` | Value: Dán Project URL từ Supabase Bước 3.
   - Key: `VITE_SUPABASE_ANON_KEY` | Value: Dán anon public key từ Supabase Bước 3.
6. Nhấn nút **Deploy**.
7. Vercel sẽ tự động build Vite trong khoảng 1 phút và cấp cho bạn tên miền miễn phí dạng:
   `https://phucnguyen-payroll.vercel.app`

### Cách 2: Deploy trực tiếp qua Vercel CLI (Dòng lệnh)
Nếu bạn cài đặt Vercel CLI trên máy tính:
```bash
npm i -g vercel
vercel login
vercel
```
Khi được hỏi thiết lập biến môi trường, nhập `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY`.

---

## PHẦN 3: KẾT NỐI & ĐỒNG BỘ TRỰC TIẾP TRONG GIAO DIỆN APP

Bạn cũng có thể kết nối hoặc thay đổi Supabase bất cứ lúc nào ngay trên giao diện web mà không cần deploy lại:
1. Mở ứng dụng, nhìn lên thanh Header trên cùng.
2. Bấm vào nút **"Đồng bộ Supabase Cloud"** (hoặc icon Đám mây).
3. Nhập **Project URL** và **API Anon Key**.
4. Bấm **"Kiểm tra kết nối"** -> Hệ thống sẽ kiểm tra tự động xem cả 7 bảng đã sẵn sàng chưa.
5. Bấm **"Đẩy dữ liệu mẫu lên Supabase"** để nạp dữ liệu đầy đủ ban đầu của Công ty Phúc Nguyên lên Cloud.
6. Kích hoạt tính năng **Đồng bộ thời gian thực (Supabase Realtime)** để khi chấm công trên điện thoại hoặc máy tính khác, dữ liệu sẽ tự nhảy tức thì!

---

## PHẦN BỔ SUNG: BẬT SAO LƯU TỰ ĐỘNG (LỊCH SỬ THAY ĐỔI)

Chạy file `supabase_history.sql` **một lần** trong Supabase → SQL Editor → Run (chạy lại nhiều lần cũng không sao).
Sau đó, mỗi khi một dòng dữ liệu bị **sửa hoặc xóa**, bản cũ sẽ tự lưu vào bảng `data_history` trong 90 ngày.

Trong app: mở **Cấu hình Supabase Cloud** → mục **Sao lưu dữ liệu Cloud & Khôi phục từ lịch sử**:
- **Tải bản sao lưu Cloud (.json)**: tải nguyên vẹn toàn bộ 8 bảng đang lưu trên Supabase. Nên tải định kỳ (ví dụ cuối mỗi kỳ lương) và cất ở Google Drive/USB.
- **Xem lịch sử thay đổi**: liệt kê 50 thay đổi gần nhất, bấm **Khôi phục** để đưa một dòng về phiên bản cũ.

---

## PHẦN BỔ SUNG: KHÓA CHU KỲ LƯƠNG THỢ THỜI VỤ

Chạy file `supabase_cycle_guard.sql` **một lần** trong Supabase → SQL Editor → Run (chạy lại nhiều lần cũng không sao).
Sau đó chu kỳ lương (Lương 1 Tuần / 2 Tuần / Tháng / Tổ Đội) chỉ đổi khi có người chủ động chọn chu kỳ mới trên app.
Máy chưa tải lại bản app mới mà lưu chấm công, đơn giá hay tạm ứng sẽ không còn ghi đè chu kỳ cũ lên Cloud.

---

## PHẦN BỔ SUNG: ĐĂNG NHẬP & SHEET PHÂN QUYỀN

- Trang quản trị giờ **bắt buộc đăng nhập**. Link chấm công di động cho thợ (`?view=chamcong`, `?worker=...`) vẫn mở thẳng, không cần mật khẩu.
- **Lần đầu mở app** (chưa có tài khoản nào): app hiện màn hình **"Tạo tài khoản quản trị đầu tiên"** → nhập họ tên, tên đăng nhập, mật khẩu (ít nhất 6 ký tự).
- Danh sách tài khoản lưu trên Supabase trong bảng `company_config`, dòng `id = 'app_users'` → **không cần chạy thêm SQL**, mọi máy dùng chung tài khoản.
- Mật khẩu chỉ lưu dạng mã băm SHA-256 có muối, không ai xem lại được. Quên mật khẩu → Quản trị vào sheet **Phân quyền** bấm **Đặt lại mật khẩu**.
- Sheet **6. Phân quyền** (chỉ Quản trị thấy): thêm/xóa/khóa tài khoản, chọn vai trò và tích từng sheet được xem:
  - **Quản trị**: toàn quyền + quản lý tài khoản.
  - **Kế toán**: mọi sheet, trừ Cấu hình (Công ty, Supabase, Zalo).
  - **Chấm công**: chỉ Danh sách & Chấm công (chính thức + thời vụ) và Dự án, không xem lương/ứng.
  - **Tùy chỉnh**: tự tích từng sheet.
- Mỗi người tự **Đổi mật khẩu** / **Đăng xuất** ở góc dưới thanh menu bên trái.
- Lưu ý: máy mới chưa kết nối Supabase cần Quản trị đăng nhập (tài khoản tạm trên máy) để cấu hình Supabase trước, sau đó app sẽ dùng danh sách tài khoản trên Cloud.

---

## PHẦN BỔ SUNG: 0. QUẢN LÝ HỒ SƠ NHÂN SỰ

Chạy file `supabase_hr_records.sql` **một lần** trong Supabase → SQL Editor → Run (chạy lại nhiều lần cũng không sao, không xóa dữ liệu).
Chưa chạy file này thì sheet 0 chỉ xem được, chưa sửa được (app sẽ hiện nhắc).

File tạo các bảng riêng cho hồ sơ:
- `hr_document_types`: danh mục loại giấy tờ (CCCD, Thẻ an toàn, HĐLĐ, Bảo hiểm 24/7, Chứng chỉ xe nâng, Khám sức khỏe, Chứng chỉ nghề, Lý lịch, Khác). Muốn thêm loại mới: thêm 1 dòng vào bảng này, app tự hiện.
- `hr_person_profiles`: thông tin bổ sung của từng người (ngày sinh, địa chỉ, liên hệ khẩn cấp).
- `hr_documents`: **mỗi giấy tờ 1 dòng** (số, ngày cấp, ngày hết hạn, nơi cấp, link file scan, người sửa cuối). Xóa trên app chỉ đánh dấu `is_deleted = true`, không mất dữ liệu.
- `hr_project_requirements`: giấy tờ bắt buộc của từng dự án.
- `hr_save_person(...)`: hàm lưu hồ sơ 1 người trong 1 giao dịch. Nếu máy khác vừa sửa cùng giấy tờ đó, app báo "Tải lại" thay vì ghi đè.
- View `hr_v_expiring_items`: xem nhanh mọi giấy tờ + HĐLĐ sắp hết hạn ngay trong Supabase, ví dụ
  `SELECT * FROM hr_v_expiring_items WHERE days_left <= 30 ORDER BY days_left;`
- Nếu đã chạy `supabase_history.sql`, mọi lần sửa/xóa hồ sơ cũng được lưu bản cũ 90 ngày. Bản sao lưu Cloud (.json) cũng gồm các bảng hồ sơ.

Phân quyền: sheet Phân quyền có thêm 3 quyền **0.1 Hồ sơ nhân sự** (xem & sửa giấy tờ), **0.2 Cảnh báo hết hạn**, **0.3 Kiểm tra vào dự án**.
Quản trị và Kế toán (tạo mới) có sẵn; vai trò Chấm công có sẵn 0.2 và 0.3. Tài khoản đã tạo trước đây cần Quản trị tích thêm quyền.
