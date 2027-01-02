/**
 * SCRIPT GOOGLE DRIVE RIÊNG CHO APP QUẢN LÝ LƯƠNG / HỒ SƠ NHÂN SỰ (PNCONS)
 *
 * Không bắt buộc: thư mục hồ sơ cùng tài khoản Google với app Mua Hàng thì dùng chung script của Mua Hàng
 * (chép 2 biến GOOGLE_DRIVE_SCRIPT_URL / SECRET sang Vercel). Chỉ cài file này khi muốn tách riêng.
 *
 * App gửi ảnh CCCD, hợp đồng, thẻ an toàn... lên đây, script lưu vào thư mục Google Drive đặt ở mục
 * 0.4 Cài Đặt Lưu Hồ Sơ, mỗi nhân viên 1 thư mục con (vd "2. TRẦN ANH MINH"; chưa có thì tự tạo).
 * Script chạy bằng tài khoản Google của người cài, nên tài khoản đó phải có quyền SỬA thư mục đó.
 *
 * CÀI 1 LẦN:
 *   1. Dán toàn bộ file này vào script mới (script.new), bấm Lưu.
 *   2. Chọn hàm caiDat ở thanh trên cùng, bấm Chạy (Run), cấp quyền Drive.
 *      Nhật ký thực thi (Execution log) hiện KHÓA BÍ MẬT: chép vào biến GOOGLE_DRIVE_SCRIPT_SECRET trên Vercel.
 *   3. Triển khai (Deploy) > Tùy chọn triển khai mới > Ứng dụng web, Thực thi bằng "Tôi",
 *      Người có quyền truy cập "Bất kỳ ai". Chép URL ứng dụng web vào biến GOOGLE_DRIVE_SCRIPT_URL trên Vercel.
 *
 * Bảo mật: khóa bí mật nằm trong Thuộc tính tập lệnh (Script Properties), không nằm trong mã.
 * App chỉ gửi file kèm "vé" ký bằng khóa đó, vé chỉ dùng cho đúng 1 thư mục và hết hạn sau 10 phút.
 * Người ngoài có link script mà không có khóa thì không ghi được gì.
 */

const TEN_KHOA = 'KHOA_BI_MAT';

/** Chạy 1 lần: tạo khóa bí mật (nếu chưa có), kiểm tra quyền Drive, in khóa ra nhật ký để chép sang Vercel */
function caiDat() {
  const props = PropertiesService.getScriptProperties();
  let khoa = props.getProperty(TEN_KHOA);
  if (!khoa) {
    khoa = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty(TEN_KHOA, khoa);
  }
  DriveApp.getRootFolder(); // buộc Google hỏi cấp quyền Drive ngay lần chạy này
  Logger.log('ĐÃ CÀI XONG. Chép dòng dưới đây vào biến GOOGLE_DRIVE_SCRIPT_SECRET trên Vercel:');
  Logger.log(khoa);
}

/** Chỉ dùng khi lỡ để lộ khóa: tạo khóa mới (nhớ cập nhật lại biến trên Vercel rồi Redeploy) */
function doiKhoaMoi() {
  PropertiesService.getScriptProperties().deleteProperty(TEN_KHOA);
  caiDat();
}

function layKhoa() {
  return PropertiesService.getScriptProperties().getProperty(TEN_KHOA) || '';
}

function kyVe(noiDung, khoa) {
  return Utilities.computeHmacSha256Signature(noiDung, khoa, Utilities.Charset.UTF_8)
    .map(function (x) { return ('0' + (x & 0xff).toString(16)).slice(-2); })
    .join('');
}

function doPost(e) {
  try {
    const khoa = layKhoa();
    if (!khoa) return traVe({ ok: false, loi: 'Script chưa cài xong: mở script, chọn hàm caiDat rồi bấm Chạy.' });
    const b = JSON.parse(e.postData.contents);
    if (b.xoa) return xoaFile(b, khoa);
    if (b.doc) return docFile(b, khoa);
    if (!b.thuMuc || !b.han || !b.ve || !b.data) return traVe({ ok: false, loi: 'Thiếu dữ liệu' });
    if (Number(b.han) < Date.now()) return traVe({ ok: false, loi: 'Vé đã hết hạn, hãy thử lại' });

    const con = String(b.thuMucCon || '');
    if (kyVe(b.thuMuc + '|' + con + '|' + b.han, khoa) !== b.ve) {
      return traVe({ ok: false, loi: 'Vé không hợp lệ: khóa bí mật trên Vercel khác khóa trong script (chạy lại caiDat để xem khóa).' });
    }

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

// Xóa file (đưa vào Thùng rác Drive, khôi phục được 30 ngày)
function xoaFile(b, khoa) {
  if (Number(b.han) < Date.now()) return traVe({ ok: false, loi: 'Vé đã hết hạn, hãy thử lại' });
  if (kyVe('xoa|' + b.xoa + '|' + b.han, khoa) !== b.ve) return traVe({ ok: false, loi: 'Vé không hợp lệ' });
  DriveApp.getFileById(b.xoa).setTrashed(true);
  return traVe({ ok: true });
}

// Đọc hình CCCD để nhân viên xem trên link chấm công. Chỉ đọc file do app đặt tên "CCCD - Mat truoc/sau - ..."
function docFile(b, khoa) {
  if (Number(b.han) < Date.now()) return traVe({ ok: false, loi: 'Vé đã hết hạn, hãy thử lại' });
  if (kyVe('doc|' + b.doc + '|' + b.han, khoa) !== b.ve) return traVe({ ok: false, loi: 'Vé không hợp lệ' });
  const f = DriveApp.getFileById(b.doc);
  if (!/^CCCD - Mat (truoc|sau) - /.test(f.getName())) return traVe({ ok: false, loi: 'File này không phải hình CCCD' });
  const blob = f.getBlob();
  return traVe({ ok: true, mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) });
}

// Mở link script trên trình duyệt để kiểm tra đã cài đúng
function doGet() {
  return traVe({ ok: true, daCaiKhoa: !!layKhoa(), thongBao: 'Script Google Drive Hồ Sơ Nhân Sự PNCONS đang chạy' });
}

function traVe(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
