# Cài script Google Drive riêng cho Hồ Sơ Nhân Sự (làm 1 lần, khoảng 5 phút)

> **Thường KHÔNG cần làm file này.** Nếu thư mục lưu hồ sơ nhân sự nằm cùng tài khoản Google với app Mua Hàng,
> chỉ cần chép 2 biến `GOOGLE_DRIVE_SCRIPT_URL` và `GOOGLE_DRIVE_SCRIPT_SECRET` từ project Mua Hàng trên Vercel sang project này,
> rồi Redeploy. App dùng chung script đó được (cùng cách ký vé). Chỉ cài script riêng khi muốn tách hẳn hoặc thư mục thuộc tài khoản khác.

Script này giúp app lưu ảnh CCCD, hợp đồng, thẻ an toàn... vào thư mục Drive của công ty.
Làm bằng **đúng tài khoản Google đang sở hữu thư mục lưu hồ sơ** (vd thư mục "PNCO- HO SO NHAN SU").

## 1. Tạo script
1. Mở https://script.new (đăng nhập đúng tài khoản Google ở trên).
2. Bấm chữ **Untitled project** ở góc trái, đổi tên thành `PNCO Ho So Nhan Su`.
3. Xóa hết chữ đang có trong ô soạn thảo, dán toàn bộ file [`google-drive/Code.gs`](../google-drive/Code.gs), bấm **Ctrl+S** để lưu.

## 2. Chạy cài đặt, lấy khóa bí mật
1. Ở thanh trên cùng, ô chọn hàm: chọn **caiDat**, bấm **Run** (Chạy).
2. Google hỏi cấp quyền: **Review permissions** → chọn tài khoản → **Advanced** (Nâng cao) →
   **Go to PNCO Ho So Nhan Su (unsafe)** → **Allow** (Cho phép). Đây là script của chính bạn nên an toàn.
3. Phía dưới hiện **Execution log** (Nhật ký thực thi) với một dòng chữ số dài: đó là **khóa bí mật**. Giữ tab này, lát chép sang Vercel.
   Không gửi khóa này qua chat / Zalo.

## 3. Triển khai thành ứng dụng web
1. Bấm nút xanh **Deploy** (Triển khai) → **New deployment** (Tùy chọn triển khai mới).
2. Bấm biểu tượng bánh răng cạnh "Select type" → chọn **Web app** (Ứng dụng web).
3. **Execute as** (Thực thi bằng): **Me** (Tôi). **Who has access** (Người có quyền truy cập): **Anyone** (Bất kỳ ai).
4. Bấm **Deploy**, rồi bấm **Copy** ở ô **Web app URL** (link dạng `https://script.google.com/macros/s/.../exec`).

## 4. Thêm 2 biến trên Vercel
Vercel → project **pnco-management-ncep** → **Settings** → **Environment Variables**, thêm:

| Key | Value |
|---|---|
| `GOOGLE_DRIVE_SCRIPT_URL` | Web app URL ở bước 3 |
| `GOOGLE_DRIVE_SCRIPT_SECRET` | Khóa bí mật ở bước 2 |

Sau đó **Deployments** → bấm **⋯** ở bản trên cùng → **Redeploy**.

## 5. Kiểm tra trong app
Mở mục cài đặt Lưu hồ sơ nhân sự trên Google Drive: dòng "Script Google Drive" phải báo **đã cài**. Dán link thư mục lưu hồ sơ → **Lưu cài đặt**,
rồi thử kéo một ảnh CCCD vào hồ sơ một người.

## Sự cố thường gặp
- **"Vé không hợp lệ"**: khóa trên Vercel khác khóa trong script. Mở script, chạy lại **caiDat** để xem khóa, chép lại vào Vercel, Redeploy.
- **"Script Google đòi đăng nhập"**: bước 3 chưa chọn **Anyone**. Deploy → Manage deployments → sửa (bút chì) → Anyone → Deploy.
- Lỡ để lộ khóa: chạy hàm **doiKhoaMoi**, chép khóa mới vào Vercel, Redeploy.
- Sửa mã script sau này: Deploy → Manage deployments → bút chì → Version: **New version** → Deploy (URL giữ nguyên).
