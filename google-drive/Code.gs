// Dùng CHUNG được với app Mua Hàng (cùng URL + cùng chuỗi bí mật). App quản lý lương dùng script này để lưu
// hồ sơ nhân sự vào thư mục "Quản Lý Nhân Sự" / "<Mã NV> - <Họ tên>". Đã cài cho Mua Hàng rồi thì không cần cài lại.
/**
 * Script nhận file từ app PNCONs và lưu vào thư mục Google Drive theo link của đơn hàng.
 * Cài 1 lần theo docs/HUONG_DAN_GOOGLE_DRIVE.md. Script chạy bằng tài khoản Google của người cài,
 * nên tài khoản đó phải có quyền SỬA các thư mục Drive được dán vào app.
 *
 * Bảo mật: app chỉ gửi file kèm "vé" có chữ ký bằng KHOA_BI_MAT (giống biến GOOGLE_DRIVE_SCRIPT_SECRET trên Vercel),
 * vé chỉ dùng cho đúng 1 thư mục và hết hạn sau 10 phút. Người ngoài không có vé thì không ghi được gì.
 * Đơn hàng dùng thư mục chung (mục Cài đặt trong app) thì script tạo / dùng lại thư mục con đặt tên theo số đơn.
 */

// Dán đúng chuỗi bí mật đã đặt ở biến GOOGLE_DRIVE_SCRIPT_SECRET trên Vercel
const KHOA_BI_MAT = 'DAN_CHUOI_BI_MAT_VAO_DAY';

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);
    if (b.xoa) return xoaFile(b);
    if (!b.thuMuc || !b.han || !b.ve || !b.data) return traVe({ ok: false, loi: 'Thiếu dữ liệu' });
    if (Number(b.han) < Date.now()) return traVe({ ok: false, loi: 'Vé đã hết hạn, hãy thử lại' });

    const con = String(b.thuMucCon || '');
    const chuKy = Utilities.computeHmacSha256Signature(b.thuMuc + '|' + con + '|' + b.han, KHOA_BI_MAT)
      .map(function (x) { return ('0' + (x & 0xff).toString(16)).slice(-2); })
      .join('');
    if (chuKy !== b.ve) return traVe({ ok: false, loi: 'Vé không hợp lệ (kiểm tra lại khóa bí mật)' });

    let thuMuc = DriveApp.getFolderById(b.thuMuc);
    if (con) {
      const ds = thuMuc.getFoldersByName(con);
      thuMuc = ds.hasNext() ? ds.next() : thuMuc.createFolder(con);
    }
    const blob = Utilities.newBlob(Utilities.base64Decode(b.data), b.mime || 'application/octet-stream', b.ten || 'file');
    const f = thuMuc.createFile(blob);
    return traVe({ ok: true, id: f.getId(), url: f.getUrl() });
  } catch (err) {
    return traVe({ ok: false, loi: 'Không lưu được vào Drive: ' + err.message });
  }
}

// Xóa file (đưa vào Thùng rác Drive, khôi phục được 30 ngày) khi người dùng bấm Xóa file trong app
function xoaFile(b) {
  if (Number(b.han) < Date.now()) return traVe({ ok: false, loi: 'Vé đã hết hạn, hãy thử lại' });
  const chuKy = Utilities.computeHmacSha256Signature('xoa|' + b.xoa + '|' + b.han, KHOA_BI_MAT)
    .map(function (x) { return ('0' + (x & 0xff).toString(16)).slice(-2); })
    .join('');
  if (chuKy !== b.ve) return traVe({ ok: false, loi: 'Vé không hợp lệ' });
  DriveApp.getFileById(b.xoa).setTrashed(true);
  return traVe({ ok: true });
}

// Mở link script trên trình duyệt để kiểm tra đã cài đúng
function doGet() {
  return traVe({ ok: true, thongBao: 'Script Google Drive cho app PNCONs đang chạy (bản 3)' });
}

function traVe(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
