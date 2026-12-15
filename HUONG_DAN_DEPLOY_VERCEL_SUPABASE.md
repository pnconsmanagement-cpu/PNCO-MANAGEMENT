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

## PHẦN BỔ SUNG: BẬT BÁO ZALO KHI THỢ THỜI VỤ CHẤM CÔNG (miễn phí)

Mỗi khi một thợ thời vụ chấm công (qua link điện thoại hoặc trên máy tính), Supabase tự gửi 1 tin Zalo cho bạn hoặc nhóm Zalo quản lý, ví dụ:

```
1. Tên Nhân Viên : TRẦN PHẠM QUẢNG ĐÔNG (PNC-TV14)
2. Ngày Làm Việc : 15/12/2026
3. Tình Trạng : Đủ Công
4. Số giờ tăng ca : 3 giờ
5. Dự án : Coherent Vsip 3
```
(Dòng tăng ca chỉ hiện khi có giờ tăng ca.)

Chỉ báo các ngày công trong 7 ngày gần nhất, nên sửa dữ liệu tháng cũ sẽ không bị gửi tin hàng loạt. Lưu lại mà không đổi gì thì cũng không gửi.

**Cài một lần:**

1. Vào **https://bot.zaloplatforms.com**, đăng nhập Zalo, bấm tạo bot mới. Bot tạo xong sẽ có **Bot Token** dạng `1234567890:AbCdEf...` (thường được gửi trong tin chào của bot trên Zalo).
2. Supabase → **SQL Editor** → New query → dán toàn bộ file `supabase_zalo_notify.sql` → **Run**.
3. Trong SQL Editor, chạy (thay bằng token thật):
   ```sql
   UPDATE public.pncons_zalo_bot_settings SET bot_token = 'DÁN_BOT_TOKEN_VÀO_ĐÂY' WHERE id = 1;
   ```
4. Mở Zalo, nhắn 1 tin bất kỳ cho bot (muốn báo vào nhóm thì thêm bot vào nhóm rồi nhắn `@tên-bot xin chào`).
5. Lấy mã cuộc trò chuyện: chạy `SELECT public.pncons_zalo_check_updates();`, **ngay sau đó nhắn 1 tin cho bot** (trong vòng 45 giây), đợi vài giây rồi chạy
   ```sql
   SELECT * FROM public.pncons_zalo_recent_chats();
   ```
   Chép giá trị cột `chat_id` của đúng cuộc trò chuyện.
6. Lưu chat_id và gửi thử:
   ```sql
   UPDATE public.pncons_zalo_bot_settings SET chat_id = 'DÁN_CHAT_ID_VÀO_ĐÂY' WHERE id = 1;
   SELECT public.pncons_zalo_send('Thử báo chấm công PNCONS');
   ```
   Nhận được tin trên Zalo là xong.

**Tắt tạm:** `UPDATE public.pncons_zalo_bot_settings SET enabled = false WHERE id = 1;` (bật lại: `true`).

Bot Token được cất trong bảng riêng, app và điện thoại không đọc được. Lỗi gửi Zalo không bao giờ làm hỏng việc lưu chấm công.
