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

## PHẦN BỔ SUNG: 0. HỒ SƠ NHÂN SỰ (CCCD, HĐLĐ, THẺ AN TOÀN, CHỨNG CHỈ)

Nhân viên chính thức (sheet 1) và thời vụ (sheet 2) tự có tên ở sheet **0. Hồ Sơ Nhân Sự**. Mỗi người có các giấy tờ:
CCCD (mặt trước + mặt sau), Hợp đồng lao động, Giấy khám sức khỏe, Thẻ an toàn hàn cắt, Thẻ an toàn làm việc trên cao,
Chứng chỉ vận hành xe nâng, Bảo hiểm 24/7, Chứng chỉ nghề khác, Giấy tờ khác.
Giấy tờ hết hạn hiện **màu đỏ**; người còn làm việc có nút **Gia hạn** (nhập giấy tờ mới, bản cũ giữ trong Lịch sử gia hạn).

### Bước 1: Tạo bảng trên Supabase
Chạy file `supabase_hr_records.sql` **một lần** trong Supabase → SQL Editor → Run (chạy lại nhiều lần cũng không sao, không xóa dữ liệu).
Chưa chạy thì sheet 0 chỉ xem được, chưa sửa được (app sẽ nhắc).

### Bước 2: Lưu ảnh vào Google Drive
Ảnh CCCD và hồ sơ **chỉ nằm trên Google Drive**, Supabase chỉ giữ link. Mỗi nhân viên có thư mục riêng, tên = số trong mã NV + họ tên in hoa:
`PNCO- HO SO NHAN SU / 1. TRẦN ANH MINH / CCCD - Mat truoc - PNC0001 - Tran Anh Minh.jpg` (thời vụ PNC-TV01 → thư mục `TV01. HỌ TÊN`).
App tự tạo thư mục con nếu chưa có; đã tạo tay đúng tên thì app dùng luôn thư mục đó.

1. Trên Google Drive (tài khoản công ty), tạo thư mục lưu hồ sơ (vd **PNCO- HO SO NHAN SU**). Copy link thư mục (dạng `drive.google.com/drive/folders/...`).
2. Script Google: **dùng chung script đã cài cho app Mua Hàng** (cùng URL, cùng chuỗi bí mật). Tài khoản cài script phải có quyền sửa thư mục ở bước 1.
   Chỉ cần chép 2 biến `GOOGLE_DRIVE_SCRIPT_URL` và `GOOGLE_DRIVE_SCRIPT_SECRET` từ project Mua Hàng trên Vercel sang. Muốn tách script riêng (tùy chọn) thì cài theo [docs/HUONG_DAN_SCRIPT_GOOGLE_DRIVE.md](docs/HUONG_DAN_SCRIPT_GOOGLE_DRIVE.md).
3. Vercel → project này → **Settings → Environment Variables**, thêm 2 biến (tick Production, Preview, Development):

| Biến | Giá trị |
|---|---|
| `GOOGLE_DRIVE_SCRIPT_URL` | URL script Google (chép từ project Mua Hàng trên Vercel) |
| `GOOGLE_DRIVE_SCRIPT_SECRET` | Chuỗi bí mật (chép từ project Mua Hàng trên Vercel) |

4. **Deployments → … → Redeploy** bản Production để app nhận biến mới.
5. Trong app: **Cài đặt → Lưu hồ sơ nhân sự trên Google Drive** (chỉ tài khoản có quyền Cài đặt), dán link thư mục ở bước 1 → **Lưu cài đặt**.
   (Supabase đã chạy `supabase_hr_records.sql` bản cũ thì chạy thêm `supabase_hr_settings.sql` một lần để có bảng cài đặt.)
   Không bắt buộc: đặt biến `GOOGLE_DRIVE_HR_FOLDER` trên Vercel thì app dùng link đó và khóa ô cài đặt.

Xem ảnh: app mở ảnh bằng trang xem của Google Drive, nên người xem phải đăng nhập Google bằng tài khoản **được chia sẻ** thư mục lưu hồ sơ.
Chỉ chia sẻ thư mục cho người làm nhân sự, **không** để "Bất kỳ ai có đường liên kết" vì có ảnh CCCD.

Lưu ý:
- Ảnh chụp điện thoại được tự thu nhỏ trước khi gửi. Mỗi file tối đa 3 MB; file PDF lớn hơn thì tải thẳng lên thư mục Drive của nhân viên rồi dán link vào ô link.
- Bấm ✕ gỡ ảnh trong app chỉ gỡ khỏi hồ sơ, file trên Drive vẫn còn.
- Bảng trên Supabase: `hr_document_types` (danh mục, thêm dòng = thêm loại giấy tờ), `hr_person_profiles`, `hr_documents` (mỗi giấy tờ 1 dòng, gia hạn thì bản cũ có `replaced_by`), `hr_document_files` (link Drive), `hr_project_requirements`, hàm `hr_save_person` (lưu 1 người trong 1 giao dịch, chặn 2 máy ghi đè), view `hr_v_expiring_items` (xem nhanh giấy tờ sắp hết hạn).

---

## PHẦN BỔ SUNG: ĐĂNG NHẬP, TRANG CÀI ĐẶT & PHÂN QUYỀN

- Trang quản trị **bắt buộc đăng nhập**. Link chấm công của thợ (`?view=chamcong`, `?worker=...`) vẫn mở thẳng, không cần mật khẩu.
- **Lần đầu mở app** (chưa có tài khoản nào): app hiện màn hình **"Tạo tài khoản quản trị đầu tiên"**.
- Tài khoản lưu trên Supabase trong bảng `company_config`, dòng `id = 'app_users'`, nên **không cần chạy thêm SQL** và mọi máy dùng chung. Mật khẩu chỉ lưu dạng mã băm SHA-256 có muối.
- **Trang Cài đặt** (menu trái → Cài Đặt, hoặc nút **Cài đặt** trên thanh tiêu đề) gom mọi thứ trước đây nằm rải rác: Lưu Data & Supabase Cloud (Link Máy 2, sao lưu), Zalo OA, Chấm công di động, Thông tin công ty, Lưu hồ sơ nhân sự trên Google Drive, và **Tài khoản & phân quyền** (chỉ Quản trị).
- Vai trò: **Quản trị** (toàn quyền), **Kế toán** (mọi sheet trừ Cài đặt), **Chấm công** (danh sách + chấm công + dự án, không thấy lương/ứng), **Tùy chỉnh** (tự tích từng sheet).
- Mỗi người tự **Đổi mật khẩu / Đăng xuất** ở cuối menu trái. Quên mật khẩu: Quản trị bấm **Đặt lại mật khẩu**.
